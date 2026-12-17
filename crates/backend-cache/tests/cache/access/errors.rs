use super::{each, policy, read, selected};
use crate::Row;

#[test]
fn origin_failures_never_replace_data() {
    each(|c| {
        let view = c.read(2, || Ok(selected(Some(policy("a")))), || Err(500));
        assert_eq!(view, Err(500));
        assert_eq!(read(&c, 3, Some(policy("a")), 42), 42);
    })
}

#[test]
fn oversized_projection_is_returned_but_never_cached() {
    each(|c| {
        let authorize = || Ok::<_, u16>(selected(Some(policy("a"))));
        let value = "x".repeat(65_536);
        let data = Row::from_iter([("total".into(), value.clone().into())]);
        let result = c.read(1, authorize, || Ok(data)).unwrap();
        assert_eq!(result["total"], value);
        assert_eq!(read(&c, 2, Some(policy("a")), 20), 20);
    });
}
