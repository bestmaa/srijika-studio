use super::action;
use crate::execute::{Value, fixture, json};

#[test]
fn typed_action_normalizes_whole_numbers_and_rejects_invalid_input() {
    let orders = fixture::orders();
    let check = |v: &Value| action::checked(&fixture::call(&orders, "cancel", v));
    for text in [r#"{"grams":100.0}"#, r#"{"grams":1e2}"#] {
        let input = serde_json::from_str(text).unwrap();
        assert_eq!(check(&input).unwrap()["grams"].as_i64(), Some(100));
    }
    assert_eq!(
        check(&Value::Null).unwrap_err().message,
        "Required field: grams"
    );
    assert_eq!(
        check(&json!({"x":1})).unwrap_err().message,
        "Unknown field."
    );
    for n in [json!(null), json!(1.25), json!(2147483648_i64), json!("5")] {
        let error = check(&json!({"grams":n})).unwrap_err();
        assert_eq!(error.message, "Invalid value for grams.");
    }
}
