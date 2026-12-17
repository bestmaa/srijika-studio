use super::{each, policy};
use crate::Row;
use srijika_cache::Access;

#[test]
fn projection_masks_and_scopes_cached_values() {
    each(|cache| {
        let fetch = |names: Vec<&str>, value: i32| {
            let view = Access {
                fields: names.into_iter().map(String::from).collect(),
                scope: Some(policy("sam")),
            };
            let data = Row::from_iter([("total".into(), value.into()), ("id".into(), 42.into())]);
            cache.read(1, || Ok::<_, u16>(view), || Ok(data)).unwrap()
        };
        let first = fetch(vec!["id", "total"], 30);
        assert_eq!(first, fetch(vec!["total", "id", "id"], 90));
        assert_eq!(fetch(vec!["total"], 40)["total"], 40);
        let limited = fetch(vec!["id"], 50);
        assert_eq!(limited["id"], 42);
        assert!(!limited.contains_key("total"));
    });
}
