use super::{Fault, Path, Result};
use std::path::PathBuf;
pub(crate) fn path(local: &Path) -> Result<PathBuf> {
    let path = local.join("data.sqlite");
    regular(&path, true)?;
    for suffix in ["-wal", "-shm", "-journal"] {
        regular(&local.join(format!("data.sqlite{suffix}")), false)?;
    }
    Ok(path)
}
fn regular(path: &Path, required: bool) -> Result<()> {
    match path.symlink_metadata() {
        Ok(meta) if meta.is_file() => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            (!required).then_some(()).ok_or(Fault::Missing)
        }
        _ => Err(Fault::Configuration),
    }
}
