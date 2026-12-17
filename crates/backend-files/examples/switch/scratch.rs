use srijika_files::{Error, Result};
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

pub(super) fn temporary() -> Result<PathBuf> {
    let time = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| Error::FAILED)?
        .as_nanos();
    let name = format!("srijika-file-{}-{time}", std::process::id());
    let root = std::env::temp_dir()
        .canonicalize()
        .map_err(|_| Error::FAILED)?;
    Ok(root.join(name))
}
