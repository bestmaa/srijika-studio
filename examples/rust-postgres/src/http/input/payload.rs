use serde_json::Value;
use srijika_operations::{Error, Result};
use std::collections::BTreeMap;
pub(super) fn parse(
    method: &str,
    headers: &BTreeMap<String, String>,
    bytes: &[u8],
) -> Result<Value> {
    let body = if matches!(method, "POST" | "PATCH") {
        let kind = headers
            .get("content-type")
            .and_then(|s| s.split(';').next());
        if !kind.is_some_and(|s| s.trim().eq_ignore_ascii_case("application/json")) {
            return Err(Error::new(415, "Expected application/json."));
        }
        serde_json::from_slice(bytes).map_err(|_| Error::new(400, "Invalid JSON."))?
    } else {
        Value::Null
    };
    Ok(body)
}
