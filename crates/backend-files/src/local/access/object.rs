use super::{AtomicBool, Local, Metadata, Result};
use crate::{Error, check};
use std::fs::File;
mod lookup;

impl Local {
    pub(super) fn open_file(&self, key: &str, flag: &AtomicBool) -> Result<(File, Metadata)> {
        let path = self.object_path(key, flag)?;
        let _guard = self.mutation.lock().map_err(|_| Error::FAILED)?;
        let before = lookup::inspect(&path)?;
        let file = File::open(path).map_err(|_| Error::FAILED)?;
        let stat = file.metadata().map_err(|_| Error::FAILED)?;
        super::super::directory::same(&before, &stat)?;
        let size = stat.len();
        if !(1..=self.limit).contains(&size) {
            return Err(Error::SIZE);
        }
        check(flag)?;
        Ok((file, Metadata { size }))
    }
}
