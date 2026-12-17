use super::{Scope, query, sql, values};
use crate::execute::{Param, fixture, json};

#[test]
fn insert_applies_scope_and_update_binds_after_its_predicates() {
    let orders = fixture::orders();
    let mut scope = Scope::default();
    scope.filter.insert("tenant".into(), "A".into());
    let input = json!({"note":"hello"});
    let mut call = fixture::call(&orders, "create", &input);
    let mut plan = query::build(&call, &scope).unwrap();
    let insert = sql::insert(&mut plan, values::checked(&call, &scope).unwrap());
    assert!(insert.ends_with(r#"("note","tenant") VALUES ($1,$2)"#));
    assert!(matches!(&plan.params[1],Param::Text(value) if value == "A"));
    call.operation = "update";
    call.id = Some("00000000-0000-0000-0000-000000000000");
    let mut plan = query::build(&call, &scope).unwrap();
    let update = sql::update(&mut plan, values::checked(&call, &scope).unwrap());
    assert!(update.ends_with(r#"SET "note" = $3 WHERE "tenant" = $1 AND "id" = $2"#));
}
