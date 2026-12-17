use super::{roundtrip::round_trip, scalars::timestamp};
use crate::Param;
use serde_json::json;
use tokio_postgres::types::Type;

#[test]
fn scalars_retain_wire_values() {
    let max = round_trip(Param::BigInt(i64::MAX), Type::INT8);
    assert_eq!(max, i64::MAX.to_string());
    assert_eq!(round_trip(Param::Integer(i32::MIN), Type::INT4), i32::MIN);
    assert_eq!(round_trip(Param::Boolean(false), Type::BOOL), false);
    assert_eq!(round_trip(Param::Text("é".into()), Type::TEXT), "é");
    let data = json!({"items":[1,null,""]});
    assert_eq!(round_trip(Param::Json(data.clone()), Type::JSONB), data);
    let bytes = Param::Bytes(vec![0, 255]);
    assert_eq!(round_trip(bytes, Type::BYTEA), json!([0, 255]));
}

#[test]
fn negative_bigints_and_pre_epoch_times_keep_their_sign() {
    let text = "1969-12-31T23:59:59.999999Z";
    assert_eq!(timestamp(text).unwrap().timestamp_micros(), -1);
    let start = Param::Timestamp(text.into());
    assert_eq!(
        round_trip(start, Type::TIMESTAMPTZ),
        "1969-12-31T23:59:59.999Z"
    );
    let min = round_trip(Param::BigInt(i64::MIN), Type::INT8);
    assert_eq!(min, i64::MIN.to_string());
}
