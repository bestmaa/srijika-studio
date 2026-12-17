use super::{Fault, Path, Result, Schema, directory, text};
use sha2::{Digest, Sha256};
pub(super) fn load(dir: &Path) -> Result<(Schema, String)> {
    directory(dir)?;
    let read = |file: &str| text(&dir.join(file), 2 * 1024 * 1024);
    let json = read("schema.json")?;
    let schema = serde_json::from_str(&json).map_err(|_| Fault::Drift)?;
    let shared = pair(&json, &read("up.sql")?);
    let checksum = pair(&shared, &read("sqlite.sql")?);
    Ok((schema, checksum))
}
fn pair(a: &str, b: &str) -> String {
    let digest = Sha256::new()
        .chain_update(a)
        .chain_update([0])
        .chain_update(b)
        .finalize();
    digest.iter().fold(String::with_capacity(64), |mut s, b| {
        use std::fmt::Write;
        let _ = write!(s, "{b:02x}");
        s
    })
}
