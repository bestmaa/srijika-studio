use super::{cell::Cell, encode, insert};
use crate::{Fault, Param, Row};
use tokio_postgres::types::{FromSql, Type};

#[test]
fn invalid_inputs_are_rejected_before_binding() {
    for input in [
        Param::Uuid("0123456789abcdef0123456789abcdef".into()),
        Param::Timestamp("2024-02-30T00:00:00Z".into()),
        Param::Timestamp("2024-01-01 00:00:00Z".into()),
        Param::Timestamp("2024-01-01T00:00:60Z".into()),
        Param::Text("a\0b".into()),
    ] {
        assert!(matches!(encode(&[input]), Err(Fault::Invalid)));
    }
}

#[test]
fn malformed_cells_and_duplicate_columns_fail_closed() {
    assert!(!Cell::accepts(&Type::NUMERIC));
    assert!(Cell::from_sql(&Type::BOOL, &[2]).is_err());
    assert!(Cell::from_sql(&Type::JSONB, &[0]).is_err());
    assert!(Cell::from_sql(&Type::UUID, &[0]).is_err());
    let mut row = Row::new();
    insert(&mut row, "id", 1.into()).unwrap();
    assert_eq!(insert(&mut row, "id", 2.into()), Err(Fault::Database));
    assert_eq!(row["id"], 1);
}
