use std::{fs::File, io::Read, path::Path};
const LIMIT: u64 = 1024 * 1024;

pub(super) fn load(path: &Path) -> Option<Vec<(String, String)>> {
    if !path.is_absolute() || !path.is_file() {
        return None;
    }
    let file = File::open(path).ok()?;
    let mut bytes = Vec::new();
    file.take(LIMIT + 1).read_to_end(&mut bytes).ok()?;
    parse(&bytes)
}

fn parse(bytes: &[u8]) -> Option<Vec<(String, String)>> {
    if bytes.len() as u64 > LIMIT {
        return None;
    }
    let rows: Vec<(String, String)> = serde_json::from_slice(bytes).ok()?;
    let hex = |b: u8| b.is_ascii_digit() || (b'a'..=b'f').contains(&b);
    let valid = rows.iter().enumerate().all(|(i, (id, checksum))| {
        id == &format!("{:06}", i + 1) && checksum.len() == 64 && checksum.bytes().all(hex)
    });
    (valid && !rows.is_empty()).then_some(rows)
}

#[cfg(test)]
mod tests;
