use super::validate;
use serde_json::json;

#[test]
fn accepts_only_grantable_codes_and_exact_templates() {
    let action = "POST /api/orders/:id/cancel";
    let routes = [action.to_string()];
    let input = json!([action, "files.read", "admin.access", action]);
    let grants = validate(&input, &routes).unwrap();
    assert_eq!(grants, [action, "files.read", "admin.access"]);
    for code in [
        "owner",
        "audit.read",
        "audit.purge",
        "POST /api/orders/1/cancel",
        "GET /api/orders/:id/cancel",
        "POST /api/orders/:id/cancel/",
    ] {
        assert!(validate(&json!([action, code]), &routes).is_err());
    }
    assert!(validate(&json!([true]), &routes).is_err());
    assert!(validate(&json!([action, null]), &routes).is_err());
    assert!(validate(&json!(vec![action; 12]), &routes).is_err());
    assert!(validate(&json!([]), &routes).unwrap().is_empty());
}
