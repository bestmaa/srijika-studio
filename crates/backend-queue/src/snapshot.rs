use crate::{Error, Result, book::Book};
use std::fs::{self, File, OpenOptions};
use std::path::{Path, PathBuf};
mod access;
mod load;
mod ownership;
mod save;

pub(crate) struct Snapshot {
    root: PathBuf,
    lock: File,
}
impl Snapshot {
    pub(crate) fn open(directory: &Path) -> Result<Self> {
        let root = directory.components().collect::<PathBuf>();
        let lock = access::lock(&root).map_err(|_| Error::Unavailable)?;
        lock.try_lock().map_err(|_| Error::Unavailable)?;
        Ok(Self { root, lock })
    }
    fn path(&self) -> PathBuf {
        self.root.join("queue.json")
    }
}
