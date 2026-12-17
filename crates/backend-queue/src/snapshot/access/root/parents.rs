use super::{Path, io};
use std::path::Component;

pub(super) fn check(root: &Path) -> io::Result<()> {
    if !root.is_absolute()
        || root.parent().is_none()
        || root.components().any(|c| c == Component::ParentDir)
    {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    for ancestor in root.ancestors().skip(1) {
        if !ancestor.symlink_metadata()?.is_dir() {
            return Err(io::ErrorKind::InvalidInput.into());
        }
    }
    Ok(())
}
