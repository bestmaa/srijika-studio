use super::{Error, Metadata, Path, Result};
use std::path::Component;

pub(super) fn parents(root: &Path) -> Result<()> {
    if root.components().any(|c| c == Component::ParentDir) || root.parent().is_none() {
        return Err(Error::FAILED);
    }
    for parent in root.ancestors().skip(1) {
        if !parent.symlink_metadata().is_ok_and(|m| m.is_dir()) {
            return Err(Error::FAILED);
        }
    }
    Ok(())
}
pub(super) fn directory(root: &Path) -> Result<Metadata> {
    let stat = root.symlink_metadata().map_err(|_| Error::FAILED)?;
    if !stat.is_dir() {
        return Err(Error::FAILED);
    }
    private(&stat)?;
    Ok(stat)
}
mod permissions;
use permissions::private;
pub(crate) use permissions::{same, verified};
