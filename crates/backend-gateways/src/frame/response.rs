use crate::contract::{Contract, normalize};
use crate::{Error, Result};

use serde_json::Value;

pub(crate) fn decode(spec: &Contract, id: &str, body: &[u8]) -> Result<Value> {
    let mut v: Value = serde_json::from_slice(body).map_err(|_| Error::FAILED)?;
    if v["version"].as_f64() != Some(1.0) || v["id"] != id || v.get("error").is_some() {
        return Err(Error::FAILED);
    }
    normalize(
        v.get_mut("output").ok_or(Error::FAILED)?.take(),
        &spec.output,
        Error::FAILED,
    )
}
