use super::{Fault, Path, Result, fs};
mod database;
pub(super) use database::path as location;
pub(super) fn directory(path: &Path) -> Result<()> {
    path.symlink_metadata()
        .is_ok_and(|m| m.is_dir())
        .then_some(())
        .ok_or(Fault::Configuration)
}
pub(super) fn text(path: &Path, limit: u64) -> Result<String> {
    let meta = path.symlink_metadata().map_err(|_| Fault::Configuration)?;
    if !meta.is_file() || meta.len() > limit {
        return Err(Fault::Configuration);
    }
    let mut data = fs::read_to_string(path).map_err(|_| Fault::Configuration)?;
    if data.starts_with('\u{feff}') {
        data.remove(0);
    }
    Ok(data)
}
