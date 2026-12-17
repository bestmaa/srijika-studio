use crate::orders::{Session, order, read};
use srijika_cache::{Cache, Row};

pub fn run(cache: Cache) -> Vec<Row> {
    let mut user = Session::staff("mia", true);
    let first = read(&cache, 10, &user, 70).unwrap();
    assert_eq!(first["total"], 70);
    assert!(!first.contains_key("internal_note"));
    assert_eq!(read(&cache, 11, &user, 70).unwrap(), first);
    let guest = Session::staff("tim", false);
    let public = read(&cache, 12, &guest, 70).unwrap();
    assert!(!public.contains_key("total"));
    user.finance = false;
    assert_eq!(read(&cache, 13, &user, 70).unwrap(), public);
    user.tenant = "south";
    assert_eq!(read(&cache, 14, &user, 70), Err(403));
    user.tenant = "north";
    user.finance = true;
    let total = cache.change(&order(), || Ok::<_, u16>(90)).unwrap();
    let latest = read(&cache, 15, &user, total).unwrap();
    assert_eq!(latest["total"], 90);
    vec![first, public, latest]
}
