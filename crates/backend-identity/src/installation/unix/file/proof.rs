use super::{File, Mode, NAME, OFlags, Result, denied, openat};
use std::{io::Read, os::unix::fs::MetadataExt};
pub(crate) fn code(dir: &File) -> Result<String> {
    let flags = OFlags::RDONLY | OFlags::NOFOLLOW | OFlags::NONBLOCK | OFlags::CLOEXEC;
    let file = File::from(openat(dir, NAME, flags, Mode::empty()).map_err(|_| denied())?);
    let info = file.metadata().map_err(|_| denied())?;
    if !info.is_file()
        || info.len() != 49
        || info.nlink() != 1
        || info.mode() & 0o077 != 0
        || info.uid() != rustix::process::geteuid().as_raw()
    {
        return Err(denied());
    }
    let mut s = String::new();
    file.take(50).read_to_string(&mut s).map_err(|_| denied())?;
    let value = s.strip_suffix('\n').ok_or_else(denied)?;
    if value.len() != 48 || !value.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(denied());
    }
    Ok(value.to_owned())
}
