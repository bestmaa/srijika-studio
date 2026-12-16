use super::denied;
use rustix::fs::{Mode, OFlags, mkdirat, openat};
use rustix::io::Errno;
use srijika_operations::Result;
use std::{fs::File, os::unix::fs::MetadataExt, path::Path};
pub(super) fn open(root: &Path) -> Result<File> {
    let api = File::open(root).map_err(|_| denied())?;
    match mkdirat(&api, ".srijika", Mode::RWXU) {
        Ok(()) | Err(Errno::EXIST) => {}
        Err(_) => return Err(denied()),
    }
    let flags = OFlags::RDONLY | OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC;
    let dir = File::from(openat(&api, ".srijika", flags, Mode::empty()).map_err(|_| denied())?);
    let info = dir.metadata().map_err(|_| denied())?;
    if info.uid() != rustix::process::geteuid().as_raw() || info.mode() & 0o022 != 0 {
        return Err(denied());
    }
    Ok(dir)
}
