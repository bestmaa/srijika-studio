use super::{Fault, Result, SqlValue, Value, encode};
use chrono::SecondsFormat;
pub(super) fn decode(raw: SqlValue, kind: &str) -> Result<Value> {
    let value = match raw {
        SqlValue::Null => Value::Null,
        SqlValue::Integer(num) if kind == "boolean" => match num {
            0 => Value::Bool(false),
            1 => Value::Bool(true),
            _ => return Err(Fault::Database),
        },
        SqlValue::Integer(num) => Value::from(i32::try_from(num).map_err(|_| Fault::Database)?),
        SqlValue::Text(s) if !s.contains('\0') => Value::String(match kind {
            "uuid" => encode::uuid(&s).map_err(|_| Fault::Database)?,
            "timestamp" => {
                encode::timestamp(&s, SecondsFormat::Millis).map_err(|_| Fault::Database)?
            }
            _ => s,
        }),
        SqlValue::Blob(bytes) => Value::from(bytes),
        _ => return Err(Fault::Database),
    };
    Ok(value)
}
