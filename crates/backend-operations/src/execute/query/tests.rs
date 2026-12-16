use super::{Scope, Value, build};
use crate::execute::{Param, fixture};

#[test]
fn typed_filters_stable_sort_and_scope() {
    let orders = fixture::orders();
    let mut call = fixture::call(&orders, "list", &Value::Null);
    let mut scope = Scope::default();
    scope.filter.insert("note".into(), Value::Null);
    let params = [
        ("sort".into(), "-amount".into()),
        ("filter.amount".into(), "-3".into()),
    ];
    call.query = &params;
    let plan = build(&call, &scope).unwrap();
    assert_eq!(plan.sort, r#""amount" DESC, "id" ASC"#);
    assert_eq!(plan.condition, r#" WHERE "note" IS NULL AND "amount" = $1"#);
    assert!(matches!(plan.params.as_slice(), [Param::Integer(-3)]));
    scope.readable = Some(vec![]);
    assert_eq!(
        build(&call, &scope).err().unwrap().message,
        "Unknown query field."
    );
}
