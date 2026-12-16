use super::{binds, cell::Cell, encode};
use crate::Param;
use bytes::BytesMut;
use serde_json::Value;
use tokio_postgres::types::{FromSql, IsNull, Type};

pub(super) fn round_trip(param: Param, ty: Type) -> Value {
    let values = encode(&[param]).unwrap();
    let mut bytes = BytesMut::new();
    let result = binds(&values)[0].to_sql_checked(&ty, &mut bytes).unwrap();
    let raw = matches!(result, IsNull::No).then_some(bytes.as_ref());
    Cell::from_sql_nullable(&ty, raw).unwrap().0
}

#[test]
fn identifiers_and_times_are_canonical() {
    let id = "ABCDEF12-3456-7890-abcd-ef1234567890";
    let time = Param::Timestamp("2026-01-02T00:15:30.456789+05:30".into());
    assert_eq!(
        round_trip(Param::Uuid(id.into()), Type::UUID),
        id.to_lowercase()
    );
    assert_eq!(
        round_trip(time, Type::TIMESTAMPTZ),
        "2026-01-01T18:45:30.456Z"
    );
    assert_eq!(round_trip(Param::Null, Type::UUID), Value::Null);
}
