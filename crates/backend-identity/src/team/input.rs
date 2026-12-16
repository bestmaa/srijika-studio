use serde_json::Value;
use srijika_operations::{Error, Result};
use std::collections::HashSet;

pub(super) fn invalid() -> Error {
    Error::new(400, "Invalid request.")
}

pub(super) fn distinct(values: &Value, limit: usize) -> Result<Vec<&str>> {
    let list = values
        .as_array()
        .filter(|v| v.len() <= limit)
        .ok_or_else(invalid)?;
    let mut names = Vec::new();
    let mut seen = HashSet::new();
    for item in list {
        let name = item.as_str().ok_or_else(invalid)?;
        if seen.insert(name) {
            names.push(name);
        }
    }
    Ok(names)
}
