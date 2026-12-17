use super::{Scope, values};
use crate::execute::{fixture, json};

#[test]
fn scoped_writes_cannot_replace_policy_fields_or_escape_write_permissions() {
    let orders = fixture::orders();
    let mut scope = Scope::default();
    scope.filter.insert("amount".into(), 1.into());
    let invalid = json!({"amount":2});
    for op in ["create", "update"] {
        let call = fixture::call(&orders, op, &invalid);
        let error = values::checked(&call, &scope).err().unwrap();
        assert_eq!(error.status, 403);
        assert_eq!(error.message, "Record outside policy scope.");
    }
    let own = json!({"amount":1.0});
    let call = fixture::call(&orders, "update", &own);
    assert!(values::checked(&call, &scope).is_ok());
    scope.writable = Some(vec![]);
    let error = values::checked(&call, &scope).err().unwrap();
    assert_eq!(error.message, "Field cannot be written: amount");
}
