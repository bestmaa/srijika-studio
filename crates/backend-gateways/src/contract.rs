use serde::Deserialize;
use std::collections::BTreeMap;
mod check;
mod defaults;
mod values;
pub(crate) use values::normalize;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Manifest {
    version: u8,
    pub gateways: BTreeMap<String, Contract>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(crate) struct Contract {
    pub mode: String,
    pub input: Shape,
    pub output: Shape,
    pub operations: Vec<String>,
    #[serde(default = "defaults::timeout")]
    pub timeout_ms: u32,
    #[serde(default = "defaults::limit")]
    pub concurrency: u32,
}
type Shape = BTreeMap<String, String>;
