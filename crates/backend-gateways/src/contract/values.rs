use super::Shape;
use crate::{Error, Result};
use serde_json::Value;

pub(crate) fn normalize(mut value: Value, fields: &Shape, error: Error) -> Result<Value> {
    let row = value.as_object_mut().ok_or(error)?;
    if row.len() != fields.len() {
        return Err(error);
    }
    for (key, kind) in fields {
        let field = row.get_mut(key).ok_or(error)?;
        match kind.as_str() {
            "integer" => {
                let n = field.as_f64().ok_or(error)?;
                if n.fract() != 0.0 || n.abs() > 9_007_199_254_740_991.0 {
                    return Err(error);
                }
                *field = Value::from(n as i64);
            }
            "text" if field.as_str().is_some_and(|s| s.len() <= 16384) => (),
            "boolean" if field.is_boolean() => (),
            _ => return Err(error),
        }
    }
    Ok(value)
}
