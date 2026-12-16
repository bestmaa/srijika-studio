use super::account::{decode, normalize};
use serde_json::json;

#[test]
fn accepts_canonical_names_and_rejects_invalid_boundaries() {
    let parse = |name: &str| normalize(&json!({"username": name}));
    assert_eq!(parse("A.b_C-7").unwrap(), "a.b_c-7");
    assert!(parse(&"A".repeat(64)).is_ok());
    assert_eq!(
        parse(&"A".repeat(65)).unwrap_err().message,
        "Invalid username"
    );
    for name in [".name", "2nd", "a b", "a/é", "a ", " x"] {
        assert_eq!(parse(name).unwrap_err().message, "Invalid request.");
    }
}

#[test]
fn public_user_never_includes_stored_credentials_or_flags() {
    let user = json!({"id":"one", "username":"member", "owner":false});
    let mut row = user.as_object().unwrap().clone();
    row.insert("verifier".into(), "private".into());
    row.insert("active".into(), true.into());
    let account = decode(row).unwrap();
    assert!(account.active);
    assert_eq!(json!(account.user), user);
}

mod require;
