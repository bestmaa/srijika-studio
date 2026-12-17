use super::support::read;
use super::{each, policy, record};
mod race;

#[test]
fn invalidate_all_variants_only_after_commit() {
    each(|c| {
        let get = |id, amount| read(&c, 1, Some(policy(id)), amount);
        let mut other = policy("mia");
        other.record.tenant = "south".into();
        assert_eq!(read(&c, 1, Some(other.clone()), 55), 55);
        assert_eq!(get("mia", 70), 70);
        assert_eq!(get("sam", 71), 71);
        let rollback = c.change(&record(), || Err::<(), _>(409));
        assert_eq!(rollback, Err(409));
        assert_eq!(get("mia", 90), 70);
        assert_eq!(get("sam", 91), 71);
        c.clone().change(&record(), || Ok::<_, u16>(())).unwrap();
        assert_eq!(get("mia", 90), 90);
        assert_eq!(get("sam", 91), 91);
        assert_eq!(read(&c, 2, Some(other), 88), 55);
        c.invalidate(&record());
        assert_eq!(get("mia", 95), 95);
    })
}
