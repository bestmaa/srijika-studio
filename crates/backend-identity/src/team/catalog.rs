use serde_json::{Value, json};
use srijika_operations::{Error, Result};

const BUILTIN: &[&str] = &[
    "files.read",
    "files.write",
    "notifications.send",
    "notifications.deliver",
    "reports.read",
    "reports.write",
    "inventory.read",
    "inventory.write",
    "admin.access",
    "admin.graph",
];

pub(super) fn permissions(routes: &[String]) -> Vec<&str> {
    BUILTIN
        .iter()
        .copied()
        .chain(routes.iter().map(String::as_str))
        .collect()
}

pub(super) fn describe(code: &str) -> Result<Value> {
    let (method, path) = code.split_once(' ').ok_or_else(Error::internal)?;
    Ok(json!({"method":method,"path":path,"code":code}))
}
