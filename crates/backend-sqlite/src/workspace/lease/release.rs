use super::{Lease, fs};
#[cfg(unix)]
use std::os::unix::fs::MetadataExt;
impl Lease {
    #[cfg(unix)]
    fn owned(&self, current: &fs::Metadata) -> bool {
        self.file
            .metadata()
            .is_ok_and(|m| m.dev() == current.dev() && m.ino() == current.ino())
    }
    #[cfg(not(unix))]
    fn owned(&self, current: &fs::Metadata) -> bool {
        self.file
            .metadata()
            .is_ok_and(|m| m.created().is_ok() && m.created().ok() == current.created().ok())
    }
}
impl Drop for Lease {
    fn drop(&mut self) {
        if self
            .path
            .symlink_metadata()
            .is_ok_and(|m| m.is_file() && self.owned(&m))
        {
            let _ = fs::remove_file(&self.path);
        }
    }
}
