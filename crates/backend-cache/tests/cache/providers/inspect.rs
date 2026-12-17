use super::{Entry, configured, policy, read};

pub(super) fn entry(value: &Entry) {
    for digest in [&value.key, &value.tag] {
        assert_eq!(digest.len(), 64);
        assert!(digest.bytes().all(|b| b.is_ascii_hexdigit()));
    }
    let row: crate::Row = serde_json::from_slice(&value.body).unwrap();
    assert_eq!(row.len(), 1);
    assert!(row.contains_key("total"));
}

#[test]
fn read_and_write_failures_cannot_return_stale_data() {
    for failure in ["read", "write", "wrong-key", "expired", "malformed"] {
        let (c, gate) = configured();
        let get = |n| read(&c, 1, Some(policy("sam")), n);
        if failure != "write" {
            assert_eq!(get(1), 1);
        }
        *gate.lock().unwrap() = failure;
        assert_eq!(get(2), 2);
        *gate.lock().unwrap() = "ok";
        assert_eq!(get(3), 3);
        assert_eq!(get(4), 3);
    }
}
