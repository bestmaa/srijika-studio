use super::{Error, Local, Path, Result};
use std::fs::{DirBuilder, Metadata};
use std::io::ErrorKind;
mod guards;
pub(super) use guards::{same, verified};

pub(super) fn prepare(root: &Path, limit: u64) -> Result<Metadata> {
    if limit == 0 || !root.is_absolute() {
        return Err(Error::INVALID);
    }
    guards::parents(root)?;
    let mut options = DirBuilder::new();
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut options, 0o700);
    if let Err(err) = options.create(root)
        && err.kind() != ErrorKind::AlreadyExists
    {
        return Err(Error::FAILED);
    }
    guards::directory(root)
}
impl Local {
    pub(super) fn verify_root(&self) -> Result<()> {
        guards::parents(&self.root)?;
        let current = guards::directory(&self.root)?;
        same(&self.directory, &current)
    }
}
