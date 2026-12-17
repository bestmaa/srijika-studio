use crate::text;
use serde_json::Value;
use srijika_operations::{Error, Result};

pub(crate) fn normalize(body: &Value) -> Result<String> {
    let name = text(body, "username", 64)?.to_lowercase();
    let valid = |b: u8| b.is_ascii_alphanumeric() || b"._-".contains(&b);
    if name.starts_with(|c: char| c.is_ascii_lowercase()) && name.bytes().all(valid) {
        Ok(name)
    } else {
        Err(Error::new(400, "Invalid request."))
    }
}
