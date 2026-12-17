use serde::Deserialize;
use std::collections::BTreeMap;
#[derive(Deserialize)]
pub struct Resource {
    pub id: String,
    pub fields: BTreeMap<String, Field>,
    pub operations: BTreeMap<String, Route>,
}
#[derive(Deserialize, Default)]
#[serde(default)]
pub struct Field {
    #[serde(rename = "type")]
    pub kind: String,
    pub private: bool,
    pub writable: bool,
    pub required: bool,
    pub primary: bool,
    pub sort: bool,
    pub filter: bool,
}
#[derive(Deserialize)]
pub struct Route {
    pub method: String,
    pub path: String,
    pub policy: String,
    pub success: u16,
    pub input: Option<BTreeMap<String, Field>>,
}
