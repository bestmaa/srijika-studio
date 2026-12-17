mod response;
use crate::contract::{Contract, normalize};
use crate::{Error, Result};
pub(crate) use response::decode;
use serde::Serialize;
use serde_json::Value;

pub(crate) const MAX: usize = 65_536;
#[derive(Serialize)]
struct Request<'a> {
    version: u8,
    id: &'a str,
    gateway: &'a str,
    input: Value,
}
pub(crate) fn encode(spec: &Contract, id: &str, gateway: &str, input: Value) -> Result<Vec<u8>> {
    let input = normalize(input, &spec.input, Error::INVALID)?;
    let request = Request {
        version: 1,
        id,
        gateway,
        input,
    };
    let body = serde_json::to_vec(&request).map_err(|_| Error::INVALID)?;
    if body.len() > MAX {
        return Err(Error::INVALID);
    }
    Ok(body)
}
