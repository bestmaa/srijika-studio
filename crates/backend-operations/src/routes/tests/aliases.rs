use super::{SOURCE, compile};
use crate::routes::register;
#[test]
fn validates_registered_aliases_before_serving_requests() {
    let mut routes = compile(SOURCE).unwrap();
    let raw = r#"[{"operation":"orders.list","path":"/api/tickets","method":"GET"}]"#;
    for (before, after) in [
        ("GET", "POST"),
        ("orders.list", "orders.missing"),
        ("tickets", "tickets/:id"),
        ("tickets", "orders"),
        ("tickets", "_admin/graph"),
        ("tickets", "_modules/auth/me"),
        ("tickets", "../orders"),
        ("tickets", "tickets?name=x"),
    ] {
        assert!(register(&mut routes, &raw.replace(before, after)).is_err());
    }
    register(&mut routes, raw).unwrap();
    assert!(register(&mut routes, raw).is_err());
    assert_eq!(routes.len(), 2);
    assert_eq!(routes[1].path(), "/api/tickets");
    assert_eq!(routes[1].name, "list");
}
