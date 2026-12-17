use super::{Connection, Fault, Result};
use serde::Deserialize;
use std::collections::BTreeMap;
mod validate;
#[derive(Deserialize)]
struct Field {
    #[serde(rename = "type")]
    kind: String,
    #[serde(default)]
    primary: bool,
    #[serde(default)]
    required: bool,
}
type Fields = BTreeMap<String, Field>;
#[derive(Deserialize)]
pub(crate) struct Schema(BTreeMap<String, Fields>);
impl Schema {
    pub(crate) fn kind(&self, table: Option<&str>, column: Option<&str>) -> Option<&str> {
        let resource = table?.strip_prefix("srijika_data_")?;
        Some(&self.0.get(resource)?.get(column?)?.kind)
    }
    pub(super) fn verify(&self, db: &Connection) -> Result<()> {
        for (name, fields) in &self.0 {
            validate::columns(db, name, fields).map_err(|_| Fault::Drift)?;
        }
        Ok(())
    }
}
