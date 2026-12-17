use super::value::DriverError;
use bytes::BytesMut;
use tokio_postgres::types::{IsNull, ToSql, Type, to_sql_checked};

// SQL NULL has no payload. The prepared statement determines its type.
#[derive(Debug)]
pub(super) struct Null;

impl ToSql for Null {
    fn to_sql(&self, _: &Type, _: &mut BytesMut) -> Result<IsNull, DriverError> {
        Ok(IsNull::Yes)
    }

    fn accepts(_: &Type) -> bool {
        true
    }

    to_sql_checked!();
}

#[test]
fn sql_null_writes_nothing_for_any_inferred_type() {
    for ty in [Type::UUID, Type::TIMESTAMPTZ, Type::INT4, Type::JSONB] {
        let mut out = BytesMut::new();
        let result = Null.to_sql_checked(&ty, &mut out).unwrap();
        assert!(matches!(result, IsNull::Yes));
        assert!(out.is_empty());
    }
    let mut out = BytesMut::new();
    let json = serde_json::Value::Null;
    let result = json.to_sql_checked(&Type::JSON, &mut out).unwrap();
    assert!(matches!(result, IsNull::No));
}
