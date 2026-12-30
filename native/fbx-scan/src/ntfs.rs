use std::fs::File;
use std::os::windows::io::AsRawHandle;
use std::path::{Component, Path, Prefix};
use std::ptr::null_mut;
use windows_sys::Win32::Storage::FileSystem::*;

pub fn check_drive(root: &Path) -> Option<()> {
    let Component::Prefix(prefix) = root.components().next()? else {
        return None;
    };
    let Prefix::Disk(letter) = prefix.kind() else {
        return None;
    };
    let drive = [letter as u16, b':' as u16, b'\\' as u16, 0];
    const DRIVE_FIXED: u32 = 3;
    // SAFETY: drive is a terminated drive name.
    (unsafe { GetDriveTypeW(drive.as_ptr()) } == DRIVE_FIXED).then_some(())
}

pub fn check_volume(file: &File) -> Option<()> {
    let mut fs = [0u16; 32];
    // SAFETY: valid file handle and bounded output array.
    unsafe {
        if GetVolumeInformationByHandleW(
            file.as_raw_handle(),
            null_mut(),
            0,
            null_mut(),
            null_mut(),
            null_mut(),
            fs.as_mut_ptr(),
            fs.len() as u32,
        ) == 0
            || !fs[..5].iter().copied().eq("NTFS\0".encode_utf16())
        {
            return None;
        }
    }

    Some(())
}
