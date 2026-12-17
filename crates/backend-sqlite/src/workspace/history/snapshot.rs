use super::{Connection, Fault, Path, Result, Schema, directory, text};
mod digest;
pub(super) fn verify(db: &Connection, dir: &Path, names: Vec<String>) -> Result<Schema> {
    let sql = "SELECT id,checksum FROM srijika_migrations ORDER BY id";
    let mut stmt = db.prepare(sql).map_err(|_| Fault::Drift)?;
    let mut rows = stmt.query([]).map_err(|_| Fault::Drift)?;
    let mut current = None;
    for (idx, name) in names.iter().enumerate() {
        let id = format!("{:06}", idx + 1);
        if id != *name || id.len() != 6 {
            return Err(Fault::Drift);
        }
        let row = rows.next().map_err(|_| Fault::Drift)?.ok_or(Fault::Drift)?;
        let (schema, hash) = digest::load(&dir.join(name))?;
        if row.get::<_, String>(0).ok() != Some(id) || row.get::<_, String>(1).ok() != Some(hash) {
            return Err(Fault::Drift);
        }
        current = Some(schema);
    }
    if rows.next().map_err(|_| Fault::Drift)?.is_some() {
        return Err(Fault::Drift);
    }
    let schema = current.ok_or(Fault::Drift)?;
    schema.verify(db)?;
    Ok(schema)
}
