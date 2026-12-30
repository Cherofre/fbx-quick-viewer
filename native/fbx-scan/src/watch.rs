//! One pending recursive read per root, polled synchronously by the scan worker.
//! No renderer debounce window and no background thread per subdirectory.
use std::cell::UnsafeCell;
use std::fs::{File, OpenOptions};
use std::io;
use std::os::windows::fs::OpenOptionsExt;
use std::os::windows::io::AsRawHandle;
use std::path::{Component, Path, PathBuf};
use std::ptr::null_mut;
use windows_sys::Win32::{
    Foundation::ERROR_IO_INCOMPLETE,
    Storage::FileSystem::*,
    System::IO::{CancelIoEx, GetOverlappedResult, OVERLAPPED},
};

const FILTER: u32 = FILE_NOTIFY_CHANGE_FILE_NAME
    | FILE_NOTIFY_CHANGE_DIR_NAME
    | FILE_NOTIFY_CHANGE_SIZE
    | FILE_NOTIFY_CHANGE_LAST_WRITE
    | FILE_NOTIFY_CHANGE_CREATION
    | FILE_NOTIFY_CHANGE_ATTRIBUTES
    | FILE_NOTIFY_CHANGE_SECURITY;
const WORDS: usize = 16 * 1024;
type Identity = (u32, u32, u32);

fn open(root: &Path) -> Option<File> {
    OpenOptions::new()
        .access_mode(FILE_LIST_DIRECTORY | FILE_READ_ATTRIBUTES)
        .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OVERLAPPED)
        .open(root)
        .ok()
}

fn identity(file: &File) -> Option<Identity> {
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    // SAFETY: file remains open and info is writable for the duration of this call.
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0 {
        return None;
    }
    Some((
        info.dwVolumeSerialNumber,
        info.nFileIndexHigh,
        info.nFileIndexLow,
    ))
}

pub struct Watch {
    file: File,
    id: Identity,
    // Stable, DWORD-aligned storage. The kernel owns both until completion.
    buffer: Box<UnsafeCell<[u32; WORDS]>>,
    request: Box<UnsafeCell<OVERLAPPED>>,
    pending: bool,
}

impl Watch {
    pub fn start(root: &Path) -> Option<Self> {
        crate::ntfs::check_drive(root)?;
        let file = open(root)?;
        crate::ntfs::check_volume(&file)?;
        let mut watch = Self {
            id: identity(&file)?,
            file,
            buffer: Box::new(UnsafeCell::new([0; WORDS])),
            request: Box::new(UnsafeCell::new(OVERLAPPED::default())),
            pending: false,
        };
        watch.arm()?;
        Some(watch)
    }

    fn arm(&mut self) -> Option<()> {
        debug_assert!(!self.pending);
        // SAFETY: only one operation on this handle, so the file itself is the
        // wait object. The allocations stay alive through completion, even on Drop.
        unsafe {
            self.request.get().write(OVERLAPPED::default());
            self.pending = ReadDirectoryChangesW(
                self.file.as_raw_handle(),
                self.buffer.get().cast(),
                (WORDS * 4) as u32,
                1,
                FILTER,
                null_mut(),
                self.request.get(),
                None,
            ) != 0;
        }
        self.pending.then_some(())
    }

    pub fn changes(&mut self, root: &Path) -> Option<Vec<PathBuf>> {
        // A watch follows the old object when its pathname is replaced.
        if identity(&open(root)?)? != self.id {
            return None;
        }
        let mut paths = Vec::new();
        // Windows buffers intervening changes on the handle. Drain every batch
        // before using the index. Rebuild from scratch under sustained churn.
        for _ in 0..16 {
            let mut bytes = 0;
            // SAFETY: the request is still allocated and belongs to this handle.
            let ok = unsafe {
                GetOverlappedResult(self.file.as_raw_handle(), self.request.get(), &mut bytes, 0)
            };
            if ok == 0 {
                if io::Error::last_os_error().raw_os_error() == Some(ERROR_IO_INCOMPLETE as i32) {
                    return Some(paths);
                }
                self.pending = false;
                return None;
            }
            self.pending = false;
            // SAFETY: the read finished, so no kernel writes until the next arm.
            let buffer = unsafe { &*self.buffer.get() };
            let data =
                unsafe { std::slice::from_raw_parts(buffer.as_ptr().cast::<u8>(), WORDS * 4) };
            parse(data.get(..bytes as usize)?, &mut paths)?;
            self.arm()?;
        }
        None
    }
}

impl Drop for Watch {
    fn drop(&mut self) {
        if self.pending {
            // SAFETY: cancellation alone does not release the kernel's pointers.
            // Wait for success or terminal error before freeing either allocation.
            unsafe {
                let handle = self.file.as_raw_handle();
                CancelIoEx(handle, self.request.get());
                GetOverlappedResult(handle, self.request.get(), &mut 0, 1);
            }
        }
    }
}

// FILE_NOTIFY_INFORMATION: offset, action, UTF-16 byte length, name.
// Zero bytes means overflow. Malformed or ambiguous names also force a rebuild.
fn parse(mut data: &[u8], paths: &mut Vec<PathBuf>) -> Option<()> {
    loop {
        let next = u32::from_le_bytes(data.get(..4)?.try_into().ok()?) as usize;
        let size = u32::from_le_bytes(data.get(8..12)?.try_into().ok()?) as usize;
        if size == 0 || !size.is_multiple_of(2) {
            return None;
        }
        let units: Vec<_> = data
            .get(12..12 + size)?
            .chunks_exact(2)
            .map(|u| u16::from_le_bytes([u[0], u[1]]))
            .collect();
        let name = String::from_utf16(&units).ok()?;
        if name.contains('~') || name.contains('\0') {
            return None;
        }
        let path = PathBuf::from(name);
        if !path.components().all(|c| matches!(c, Component::Normal(_))) {
            return None;
        }
        paths.push(path);
        if next == 0 {
            return Some(());
        }
        if next < 12 + size {
            return None;
        }
        data = data.get(next..)?;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn lost_or_invalid_notifications_are_not_hits() {
        for bytes in [
            &[][..],
            &[0; 12],
            &[0, 0, 0, 0, 1, 0, 0, 0, 10, 0, 0, 0, 97, 0],
        ] {
            assert!(parse(bytes, &mut vec![]).is_none());
        }
    }
}
