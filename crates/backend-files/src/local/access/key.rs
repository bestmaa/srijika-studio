use super::{AtomicBool, Local, Result};
use crate::{check, validate_key};
use std::path::PathBuf;

impl Local {
    pub(crate) fn object_path(&self, key: &str, flag: &AtomicBool) -> Result<PathBuf> {
        validate_key(key)?;
        check(flag)?;
        self.verify_root()?;
        Ok(self.root.join(key))
    }
}
