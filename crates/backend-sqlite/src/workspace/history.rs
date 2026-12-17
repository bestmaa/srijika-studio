use super::{Connection, Fault, Path, Result, Schema, directory, fs, text};
mod snapshot;
pub(super) fn check(db: &Connection, root: &Path) -> Result<Schema> {
    let parent = root.join("migrations");
    directory(&parent)?;
    let dir = parent.join("srijika");
    directory(&dir)?;
    let mut names = Vec::new();
    for entry in fs::read_dir(&dir).map_err(|_| Fault::Drift)? {
        let name = entry.map_err(|_| Fault::Drift)?.file_name();
        let id = name.to_str().ok_or(Fault::Drift)?;
        if !id.starts_with(".pending-") {
            names.push(id.to_string());
        }
    }
    names.sort();
    snapshot::verify(db, &dir, names).map_err(|_| Fault::Drift)
}
