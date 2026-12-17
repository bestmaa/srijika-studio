use super::{Fault, Param, Result, SqlValue};
use chrono::SecondsFormat;
mod scalar;
pub(super) use scalar::{timestamp, uuid};
pub(super) fn bind(params: &[Param]) -> Result<Vec<SqlValue>> {
    params.iter().map(value).collect()
}
fn value(param: &Param) -> Result<SqlValue> {
    Ok(match param {
        Param::Null => SqlValue::Null,
        Param::Boolean(flag) => SqlValue::Integer(i64::from(*flag)),
        Param::Integer(num) => SqlValue::Integer(i64::from(*num)),
        Param::BigInt(num) => SqlValue::Integer(*num),
        Param::Text(text) if text.contains('\0') => return Err(Fault::Invalid),
        Param::Text(text) => SqlValue::Text(text.clone()),
        Param::Uuid(id) => SqlValue::Text(uuid(id)?),
        Param::Timestamp(raw) => SqlValue::Text(timestamp(raw, SecondsFormat::Micros)?),
        Param::Json(json) => SqlValue::Text(json.to_string()),
        Param::Bytes(bytes) => SqlValue::Blob(bytes.clone()),
    })
}
