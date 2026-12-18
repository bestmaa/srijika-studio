use crate::Error;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::BTreeMap;
mod params;
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Request {
    pub method: String,
    pub path: String,
    #[serde(default, deserialize_with = "crate::headers::read")]
    pub headers: BTreeMap<String, String>,
    #[serde(default)]
    pub body: Value,
}
#[derive(Serialize)]
pub struct Reply {
    pub status: u16,
    pub body: Value,
}
impl From<Error> for Reply {
    fn from(error: Error) -> Self {
        Self {
            status: error.status,
            body: json!({"error":error.message}),
        }
    }
}
