use super::{each, policy, read};
use srijika_cache::Cache;

#[test]
fn defaults_and_invalid_scopes_bypass() {
    let disabled = Cache::default();
    for value in [1, 2] {
        assert_eq!(read(&disabled, 3, Some(policy("a")), value), value as i64);
    }
    each(|c| {
        let mut never = policy("a");
        never.ttl_ms = 0;
        for scope in [None, Some(policy("")), Some(never)] {
            assert_eq!(read(&c, 3, scope.clone(), 1), 1);
            assert_eq!(read(&c, 3, scope, 2), 2);
        }
    })
}

#[test]
fn expiration_is_exclusive_and_overflow_bypasses() {
    each(|c| {
        let get = |t, v| read(&c, t, Some(policy("a")), v);
        assert_eq!(get(1, 10), 10);
        assert_eq!(get(10, 20), 10);
        assert_eq!(get(11, 30), 30);
        assert_eq!(get(u64::MAX, 40), 40);
    })
}
