#![cfg_attr(not(unix), allow(unused_variables))]
use super::{Error, Metadata, Result};
#[cfg(unix)]
use std::os::unix::fs::MetadataExt;

pub(super) fn private(stat: &Metadata) -> Result<()> {
    #[cfg(unix)]
    if stat.mode() & 0o077 != 0 {
        return Err(Error::FAILED);
    }
    Ok(())
}
pub(crate) fn verified(stat: &Metadata) -> Result<()> {
    if !stat.is_file() {
        return Err(Error::FAILED);
    }
    #[cfg(unix)]
    if stat.nlink() != 1 {
        return Err(Error::FAILED);
    }
    private(stat)
}
pub(crate) fn same(a: &Metadata, b: &Metadata) -> Result<()> {
    #[cfg(unix)]
    if a.dev() != b.dev() || a.ino() != b.ino() {
        return Err(Error::FAILED);
    }
    Ok(())
}
