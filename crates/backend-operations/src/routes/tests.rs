use super::compile;
const SOURCE: &str = r#"[{
"id":"orders",
"fields":{"id":{"type":"uuid","primary":true},"note":{"type":"text"}},
"operations":{"list":{"policy":"read","method":"GET","path":"/api/orders","success":200}}
}]"#;
#[test]
fn rejects_inconsistent_tables_and_routes_at_startup() {
    assert!(compile(SOURCE).is_ok());
    for (before, after) in [
        ("orders", "Orders"),
        ("note", "a.b"),
        ("text", "blob"),
        ("uuid", "integer"),
        ("GET", "PATCH"),
        ("200", "204"),
        ("true", r#"true, "private":true"#),
        ("true", r#"true, "writable":true"#),
        ("true", "false"),
        (r#""text""#, r#""text","primary":true"#),
        (r#""text""#, r#""text","private":true,"filter":true"#),
        ("200", r#"200,"input":{}"#),
    ] {
        assert!(compile(&SOURCE.replace(before, after)).is_err());
    }
}
mod aliases;
