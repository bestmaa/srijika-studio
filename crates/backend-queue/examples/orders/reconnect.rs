use super::feature::Orders;
use srijika_queue::{Config, Error, Local, Queue};

#[test]
fn relay_only_retires_an_event_after_acceptance() {
    let mut orders = Orders::default();
    let offline = Local::memory(Config::default()).unwrap();
    offline.shutdown(1000).unwrap();
    orders.mark_ready(42, 1000, true);
    assert_eq!(orders.relay(&offline, 1001), Err(Error::Closed));
    let live = Local::memory(Config::default()).unwrap();
    orders.relay(&live, 1002).unwrap();
    let job = live.claim(1002).unwrap().unwrap();
    assert_eq!(job.id, "order:42:ready:kitchen");
    assert_eq!(job.deadline_ms, 121000);
    let after = Local::memory(Config::default()).unwrap();
    orders.relay(&after, 1003).unwrap();
    assert!(after.claim(1003).unwrap().is_none());
}
