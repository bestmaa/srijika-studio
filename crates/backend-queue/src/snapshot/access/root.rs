use super::{Path, io};
use std::fs::DirBuilder;
mod parents;

pub(super) fn prepare(root: &Path) -> io::Result<()> {
    parents::check(root)?;
    let mut opts = DirBuilder::new();
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut opts, 0o700);
    if let Err(err) = opts.create(root)
        && err.kind() != io::ErrorKind::AlreadyExists
    {
        return Err(err);
    }
    let meta = root.symlink_metadata()?;
    if !meta.is_dir() {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    #[cfg(unix)]
    if std::os::unix::fs::MetadataExt::mode(&meta) & 0o077 != 0 {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    Ok(())
}
