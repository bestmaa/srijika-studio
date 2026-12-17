use serde_json::Value;
use srijika_service::Failure;
use std::collections::BTreeMap;

pub fn parse(
    method: &str,
    headers: &BTreeMap<String, String>,
    bytes: &[u8],
) -> Result<Value, Failure> {
    if !matches!(method, "POST" | "PATCH") {
        return if bytes.is_empty() {
            Ok(Value::Null)
        } else {
            Err(Failure::invalid())
        };
    }
    let media = headers
        .get("content-type")
        .and_then(|value| value.split(';').next());
    if !media.is_some_and(|s| s.trim().eq_ignore_ascii_case("application/json")) {
        return Err(Failure::new(415, "Expected application/json."));
    }
    serde_json::from_slice(bytes).map_err(|_| Failure::new(400, "Invalid JSON."))
}
