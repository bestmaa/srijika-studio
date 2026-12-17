use super::{Config, END, Error, Local, Queue, START, State};
#[test]
fn leases_survive_restart_and_fence_stale_workers() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path().join("orders");
    let open = || Local::open(&dir, Config::default()).unwrap();
    let queue = open();
    queue.enqueue("notice", 27, END, START).unwrap();
    let old = queue.claim(START).unwrap().unwrap();
    drop(queue);
    let resumed = open();
    let now = old.lease_until_ms;
    assert_eq!(resumed.status("notice", now - 1), Ok(State::Leased));
    assert!(resumed.claim(now - 1).unwrap().is_none());
    let mut current = resumed.claim(now).unwrap().unwrap();
    assert_eq!((current.attempt, current.payload), (2, 27));
    assert_ne!(old.token, current.token);
    assert_eq!(resumed.ack(&old, now), Err(Error::Stale));
    assert_eq!(resumed.retry(&old, now), Err(Error::Stale));
    let valid = std::mem::replace(&mut current.token, old.token);
    assert_eq!(resumed.ack(&current, now), Err(Error::Stale));
    current.token = valid;
    assert_eq!(resumed.ack(&current, now), Ok(State::Done));
}
