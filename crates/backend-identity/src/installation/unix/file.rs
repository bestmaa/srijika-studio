use super::{NAME, denied};
use rustix::fs::{Mode, OFlags, openat};
use rustix::io::Errno;
use srijika_operations::Result;
use std::fs::File;
use std::io::Write;
mod proof;
pub(super) use proof::code as read;
pub(super) fn create(dir: &File) -> Result<()> {
    let flags = OFlags::WRONLY | OFlags::NOFOLLOW | OFlags::CREATE | OFlags::EXCL | OFlags::CLOEXEC;
    let proof = crate::secret::random(24)?;
    let fd = match openat(dir, NAME, flags, Mode::RUSR | Mode::WUSR) {
        Ok(fd) => fd,
        Err(Errno::EXIST) => return Ok(()),
        Err(_) => return Err(denied()),
    };
    let mut file = File::from(fd);
    writeln!(file, "{proof}")
        .and_then(|_| file.sync_all())
        .map_err(|_| denied())
}
