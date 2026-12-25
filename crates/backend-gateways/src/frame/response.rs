use crate::contract::{Contract, normalize};
use crate::{Error, Result};
use fields::Fields;
use serde_json::Value;
mod fields;
mod number;
mod scalar;

pub(crate) fn decode(spec: &Contract, id: &str, body: &[u8]) -> Result<Value> {
    let fields: Fields = serde_json::from_slice(body).map_err(|_| Error::FAILED)?;
    if fields.0.len() != 3 || fields.scalar("id")? != id || fields.scalar("version")? != 1 {
        return Err(Error::FAILED);
    }
    let raw = fields.0.get("output").ok_or(Error::FAILED)?.get();
    let output: Fields = serde_json::from_str(raw).map_err(|_| Error::FAILED)?;
    if output.0.len() != spec.output.len() {
        return Err(Error::FAILED);
    }
    let mut row = serde_json::Map::new();
    for key in spec.output.keys() {
        row.insert(key.clone(), output.scalar(key)?);
    }
    normalize(Value::Object(row), &spec.output, Error::FAILED)
}
