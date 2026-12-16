use super::{BTreeMap, Error, Field, Param, Result, Value};
mod scalar;
pub(super) use scalar::{filter, same};
use scalar::{valid_time, valid_uuid};

pub(super) type Fields = BTreeMap<String, Field>;

pub(super) fn param(fields: &Fields, key: &str, value: &Value) -> Result<Param> {
    let field = fields
        .get(key)
        .ok_or_else(|| Error::new(400, "Unknown field."))?;
    let integer = value.as_f64().filter(|n| *n == *n as i32 as f64);
    match (field.kind.as_str(), value) {
        (_, Value::Null) if !field.required && !field.primary => Ok(Param::Null),
        ("boolean", Value::Bool(v)) => Ok(Param::Boolean(*v)),
        ("text", Value::String(v)) if !v.contains('\0') => Ok(Param::Text(v.clone())),
        ("uuid", Value::String(v)) if valid_uuid(v) => Ok(Param::Uuid(v.clone())),
        ("timestamp", Value::String(v)) if valid_time(v) => Ok(Param::Timestamp(v.clone())),
        ("integer", _) if let Some(n) = integer => Ok(Param::Integer(n as i32)),
        _ => Err(Error::new(400, format!("Invalid value for {key}."))),
    }
}

pub(super) fn required(fields: &Fields, present: impl Fn(&str) -> bool) -> Result<()> {
    for (key, field) in fields {
        if field.required && !field.primary && !present(key) {
            return Err(Error::new(400, format!("Required field: {key}")));
        }
    }
    Ok(())
}
