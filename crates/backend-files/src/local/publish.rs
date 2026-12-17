use super::{Error, Local, Result, directory, stage};
use crate::{Metadata, check, transfer};
use std::io::{ErrorKind, Read};
use std::sync::atomic::AtomicBool;

impl Local {
    pub(super) fn put(&self, key: &str, src: &mut dyn Read, flag: &AtomicBool) -> Result<Metadata> {
        let target = self.object_path(key, flag)?;
        let mut stage = stage::create(self)?;
        let meta = transfer(src, &mut stage.file, self.limit, flag)?;
        stage.file.sync_all().map_err(|_| Error::FAILED)?;
        let _guard = self.mutation.lock().map_err(|_| Error::FAILED)?;
        self.verify_root()?;
        let name = stage.path.symlink_metadata().map_err(|_| Error::FAILED)?;
        directory::verified(&name)?;
        if name.len() != meta.size {
            return Err(Error::FAILED);
        }
        directory::same(&name, &stage.file.metadata().map_err(|_| Error::FAILED)?)?;
        check(flag)?;
        std::fs::hard_link(&stage.path, target).map_err(|err| match err.kind() {
            ErrorKind::AlreadyExists => Error::EXISTS,
            _ => Error::FAILED,
        })?;
        drop(stage);
        Ok(meta)
    }
}
