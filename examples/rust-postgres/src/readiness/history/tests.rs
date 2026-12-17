use super::{LIMIT, load, parse};
use serde_json::json;
use std::path::Path;

#[test]
fn accepts_only_a_complete_ordered_review() {
    let digest = "09af".repeat(16);
    let rows = json!([["000001", digest], ["000002", digest]]);
    assert_eq!(parse(rows.to_string().as_bytes()).unwrap().len(), 2);
    for invalid in [
        json!([]),
        json!({"id":"000001","checksum":digest}),
        json!([["000001", digest, "extra"]]),
        json!([["000001", "x".repeat(64)]]),
        json!([["000001", digest.to_uppercase()]]),
        json!([["000001", "0".repeat(63)]]),
        json!([["000002", digest]]),
        json!([["000001", digest], ["000001", digest]]),
    ] {
        assert!(parse(invalid.to_string().as_bytes()).is_none());
    }
    let oversized = format!("{}{}", rows, " ".repeat(LIMIT as usize));
    assert!(parse(oversized.as_bytes()).is_none());
    assert!(load(Path::new("relative.json")).is_none());
    assert!(load(&std::env::temp_dir()).is_none());
}
