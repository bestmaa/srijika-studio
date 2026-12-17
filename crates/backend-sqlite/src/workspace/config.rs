use super::{Fault, Path, PathBuf, Result, directory, text};
use serde::Deserialize;
#[derive(Deserialize)]
struct Config {
    version: u8,
    driver: String,
}
pub(crate) fn root_path(root: &Path) -> Result<PathBuf> {
    directory(root)?;
    root.canonicalize().map_err(|_| Fault::Configuration)
}
pub(crate) fn sqlite(root: &Path) -> Result<bool> {
    let source = text(&root.join("srijika.database.json"), 4096)?;
    let parsed: Config = serde_json::from_str(&source).map_err(|_| Fault::Configuration)?;
    match (parsed.version, parsed.driver.as_str()) {
        (1, "sqlite") => Ok(true),
        (1, "postgres") => Ok(false),
        _ => Err(Fault::Configuration),
    }
}
