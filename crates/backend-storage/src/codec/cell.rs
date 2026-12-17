use super::value::DriverError;
use serde_json::Value;
use tokio_postgres::types::{FromSql, Type, accepts};

pub(super) struct Cell(pub(super) Value);

impl<'a> FromSql<'a> for Cell {
    accepts!(
        BOOL,
        INT2,
        INT4,
        INT8,
        OID,
        TEXT,
        VARCHAR,
        BPCHAR,
        NAME,
        UUID,
        TIMESTAMPTZ,
        JSON,
        JSONB,
        BYTEA
    );

    fn from_sql(ty: &Type, raw: &'a [u8]) -> Result<Self, DriverError> {
        super::value::decode(ty, raw).map(Self)
    }

    fn from_sql_null(_: &Type) -> Result<Self, DriverError> {
        Ok(Self(Value::Null))
    }
}
