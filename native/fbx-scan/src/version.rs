use std::path::Path;

#[cfg(not(windows))]
pub fn read(_: &Path) -> Option<String> {
    None
}

// The handle lives only for this probe. Fail closed if another process has
// write access: NTFS can coalesce repeated writes while a writer stays open.
#[cfg(windows)]
pub fn read(path: &Path) -> Option<String> {
    use std::fs::OpenOptions;
    use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::{
        Storage::FileSystem::*,
        System::{
            Ioctl::{FSCTL_READ_FILE_USN_DATA, USN_RECORD_V2},
            IO::DeviceIoControl,
        },
    };
    crate::ntfs::check_drive(path)?;
    let file = OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ | FILE_SHARE_DELETE)
        .open(path)
        .ok()?;
    crate::ntfs::check_volume(&file)?;
    let handle = file.as_raw_handle();
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    let mut basic = FILE_BASIC_INFO::default();
    let mut record = [0u8; 4096];
    let mut bytes = 0;
    // SAFETY: synchronous calls on one live handle; each output is writable
    // for the exact indicated size. No input requests the NTFS V2 layout.
    unsafe {
        if GetFileInformationByHandle(handle, &mut info) == 0
            || info.dwFileAttributes & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT)
                != 0
            || info.nFileSizeHigh != 0
            || info.nFileSizeLow > 64 * 1024 * 1024
            || GetFileInformationByHandleEx(
                handle,
                FileBasicInfo,
                (&raw mut basic).cast(),
                size_of::<FILE_BASIC_INFO>() as u32,
            ) == 0
            || DeviceIoControl(
                handle,
                FSCTL_READ_FILE_USN_DATA,
                null(),
                0,
                record.as_mut_ptr().cast(),
                record.len() as u32,
                &mut bytes,
                null_mut(),
            ) == 0
        {
            return None;
        }
    }
    let offset = std::mem::offset_of!(USN_RECORD_V2, Usn);
    let length = u32::from_le_bytes(record[..4].try_into().ok()?);
    if length > bytes || length < (offset + 8) as u32 || record[4..6] != [2, 0] {
        return None;
    }
    let usn = i64::from_le_bytes(record[offset..offset + 8].try_into().ok()?);
    if usn <= 0 || basic.ChangeTime <= 0 {
        return None;
    }
    Some(format!(
        "{}:{}:{}:{}:{}:{}:{}:{}",
        info.dwVolumeSerialNumber,
        info.nFileIndexHigh,
        info.nFileIndexLow,
        basic.CreationTime,
        basic.ChangeTime,
        basic.LastWriteTime,
        info.nFileSizeLow,
        usn
    ))
}
