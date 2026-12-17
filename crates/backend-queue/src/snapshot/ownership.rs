use super::{Snapshot, access};
use std::io;
#[cfg(unix)]
use std::os::unix::fs::MetadataExt;

impl Snapshot {
    pub(super) fn verify(&self) -> io::Result<()> {
        let file = self.root.join("owner.lock").symlink_metadata()?;
        access::verify(&file)?;
        #[cfg(unix)]
        {
            let disk = self.lock.metadata()?;
            if (file.dev(), file.ino()) != (disk.dev(), disk.ino()) {
                return Err(io::ErrorKind::InvalidData.into());
            }
        }
        Ok(())
    }
    pub(super) fn mark(&self) -> io::Result<()> {
        if self.lock.metadata()?.len() == 0 {
            self.lock.set_len(1)?;
            self.lock.sync_all()?;
        }
        Ok(())
    }
}
