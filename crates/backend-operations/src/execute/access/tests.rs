use super::{Scope, Value, project};
use crate::execute::{fixture, json};

#[test]
fn projected_rows_never_include_unknown_or_private_keys() {
    let orders = fixture::orders();
    let call = fixture::call(&orders, "read", &Value::Null);
    let scope = Scope {
        readable: Some(vec!["note".into(), "tenant".into()]),
        ..Scope::default()
    };
    let row = json!({"id":"1","tenant":"A","unknown":1,"note":null});
    let result = project(row.as_object().unwrap().clone(), &call, &scope);
    assert_eq!(Value::Object(result), json!({"note":null}));
}

#[test]
fn primary_identifiers_cannot_be_written_by_an_operation() {
    let field = crate::Field {
        primary: true,
        writable: true,
        ..Default::default()
    };
    assert!(!super::writable(&field, &Scope::default(), "id"));
}
