use super::Program;
use crate::{Error, Result};
use std::path::Component;
impl Program {
    pub(super) fn check(&self) -> Result<()> {
        let relative = self
            .path
            .strip_prefix(&self.root)
            .map_err(|_| Error::CONFIG)?;
        let mut path = self.root.clone();
        for step in relative.components() {
            if !matches!(step, Component::Normal(_)) {
                return Err(Error::CONFIG);
            }
            path.push(step);
            let meta = path.symlink_metadata().map_err(|_| Error::CONFIG)?;
            if meta.is_symlink() {
                return Err(Error::CONFIG);
            }
        }
        if !path.is_file() || path.canonicalize().ok().as_ref() != Some(&path) {
            return Err(Error::CONFIG);
        }
        Ok(())
    }
}
