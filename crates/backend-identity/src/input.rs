use serde_json::Value;
use srijika_operations::{Error, Result};
pub(crate) fn text<'a>(body: &'a Value, field: &str, max: usize) -> Result<&'a str> {
    body.get(field)
        .and_then(Value::as_str)
        .filter(|s| {
            !s.trim().is_empty() && s.encode_utf16().count() <= max && !s.bytes().any(|b| b < 32)
        })
        .ok_or_else(|| Error::new(400, format!("Invalid {field}")))
}
