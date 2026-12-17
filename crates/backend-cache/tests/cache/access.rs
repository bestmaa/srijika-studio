use super::support::{order, read, selected};
use super::{each, policy};
mod bypass;
mod errors;
mod identity;
mod projection;

#[test]
fn route_and_field_changes_apply_to_warm_entries() {
    each(|c| {
        let scope = || Some(policy("sam"));
        assert_eq!(read(&c, 1, scope(), 100), 100);
        let denied = c.read(2, || Err(403), || panic!("no access"));
        assert_eq!(denied, Err(403));
        let mut limited = selected(scope());
        limited.fields.clear();
        let result = c
            .read(3, || Ok::<_, u16>(limited), || Ok(order(120)))
            .unwrap();
        assert!(result.is_empty());
        assert_eq!(read(&c, 4, scope(), 120), 100);
    });
}
