use super::{Error, Local, PathBuf, Result};
use std::fs::{self, File};
mod open;

pub(super) struct Stage<'a> {
    pub file: File,
    pub path: PathBuf,
    local: &'a Local,
}

pub(super) fn create(local: &Local) -> Result<Stage<'_>> {
    for _ in 0..32 {
        let path = local.root.join(open::name());
        if let Some(file) = open::private(&path)? {
            return Ok(Stage { file, path, local });
        }
    }
    Err(Error::FAILED)
}

impl Drop for Stage<'_> {
    fn drop(&mut self) {
        if self.local.verify_root().is_ok()
            && let Ok(current) = self.path.symlink_metadata()
            && let Ok(original) = self.file.metadata()
            && super::directory::same(&original, &current).is_ok()
        {
            let _ = fs::remove_file(&self.path);
        }
    }
}
