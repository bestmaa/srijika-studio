use super::{AtomicBool, Error, Local, Result, check};
use std::fs::{self, Metadata};
use std::io::ErrorKind;
use std::path::Path;

pub(super) fn inspect(path: &Path) -> Result<Metadata> {
    let stat = path.symlink_metadata().map_err(|e| match e.kind() {
        ErrorKind::NotFound => Error::MISSING,
        _ => Error::FAILED,
    })?;
    crate::local::directory::verified(&stat)?;
    Ok(stat)
}
impl Local {
    pub(crate) fn remove_file(&self, key: &str, cancel: &AtomicBool) -> Result<()> {
        let path = self.object_path(key, cancel)?;
        let _guard = self.mutation.lock().map_err(|_| Error::FAILED)?;
        match inspect(&path) {
            Err(Error::MISSING) => return Ok(()),
            other => other?,
        };
        check(cancel)?;
        match fs::remove_file(path) {
            Err(e) if e.kind() != ErrorKind::NotFound => Err(Error::FAILED),
            _ => Ok(()),
        }
    }
}
