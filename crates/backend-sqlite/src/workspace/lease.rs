use super::{Fault, PathBuf, Result, fs};
use std::io::{ErrorKind, Write};
#[cfg(unix)]
use std::os::unix::fs::OpenOptionsExt;
mod release;
pub(super) struct Lease {
    path: PathBuf,
    file: fs::File,
}
impl Lease {
    pub(super) fn take(path: PathBuf) -> Result<Self> {
        let mut flags = fs::OpenOptions::new();
        flags.write(true).create_new(true);
        #[cfg(unix)]
        flags.mode(0o600);
        let file = flags.open(&path).map_err(|error| match error.kind() {
            ErrorKind::AlreadyExists => Fault::Busy,
            _ => Fault::Unavailable,
        })?;
        let mut lease = Self { path, file };
        writeln!(lease.file, "{}", std::process::id()).map_err(|_| Fault::Unavailable)?;
        Ok(lease)
    }
}
