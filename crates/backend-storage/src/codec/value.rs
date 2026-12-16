use super::scalars;
use chrono::DateTime;
use serde_json::Value;
use tokio_postgres::types::{FromSql, Type};
use uuid::Uuid;

pub(super) type DriverError = Box<dyn std::error::Error + Sync + Send>;

pub(super) fn decode(ty: &Type, raw: &[u8]) -> Result<Value, DriverError> {
    Ok(match *ty {
        Type::BOOL if matches!(raw, [0] | [1]) => Value::Bool(raw == [1]),
        Type::INT2 => i16::from_sql(ty, raw)?.into(),
        Type::INT4 => i32::from_sql(ty, raw)?.into(),
        Type::INT8 => i64::from_sql(ty, raw)?.to_string().into(),
        Type::OID => u32::from_sql(ty, raw)?.into(),
        Type::TEXT | Type::VARCHAR | Type::BPCHAR | Type::NAME => String::from_sql(ty, raw)?.into(),
        Type::UUID => Uuid::from_sql(ty, raw)?.to_string().into(),
        Type::TIMESTAMPTZ => scalars::format(DateTime::from_sql(ty, raw)?)?.into(),
        Type::JSON | Type::JSONB => Value::from_sql(ty, raw)?,
        Type::BYTEA => raw.to_vec().into(),
        _ => return Err("Unsupported PostgreSQL value".into()),
    })
}
