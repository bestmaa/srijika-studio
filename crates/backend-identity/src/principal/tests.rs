use super::permits;
use serde_json::json;
#[test]
fn owner_is_a_protected_account_flag() {
    let role = json!({"owner":false,"grants":["owner","GET /api/orders"]});
    assert!(!permits(&role, "owner"));
    assert!(permits(&role, "GET /api/orders"));
    assert!(!permits(&role, "GET /api/orders/:id"));
    assert!(!permits(&role, "admin.access"));
    assert!(permits(&json!({"owner":true}), "owner"));
    assert!(!permits(&json!(null), "GET /api/orders"));
}
