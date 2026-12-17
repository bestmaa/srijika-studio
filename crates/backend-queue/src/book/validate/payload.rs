use crate::{Error, Result};
use serde::{Serialize, de::DeserializeOwned};
use serde_json::Value;
mod depth;

pub(crate) trait Payload: Serialize + DeserializeOwned + PartialEq {}
impl<T: Serialize + DeserializeOwned + PartialEq> Payload for T {}

pub(crate) fn encode<T: Payload>(input: T) -> Result<Value> {
    let data = serde_json::to_vec(&input).map_err(|_| Error::Invalid)?;
    if data.len() > 65536 {
        return Err(Error::Invalid);
    }
    let value: Value = serde_json::from_slice(&data).map_err(|_| Error::Invalid)?;
    if !depth::allowed(&value, 0)
        || serde_json::from_value::<T>(value.clone()).map_err(|_| Error::Invalid)? != input
    {
        return Err(Error::Invalid);
    }
    Ok(value)
}
pub(super) fn validate<T: Payload>(value: &Value) -> Result<()> {
    let typed = serde_json::from_value::<T>(value.clone()).map_err(|_| Error::Unavailable)?;
    if encode(typed).as_ref() != Ok(value) {
        return Err(Error::Unavailable);
    }
    Ok(())
}
