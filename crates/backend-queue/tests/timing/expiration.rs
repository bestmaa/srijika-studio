use super::{Config, END, Error, Local, Queue, START, State};

#[test]
fn deadline_fences_leases_and_survives_duplicate_enqueue() {
    let queue = Local::memory(Config::default()).unwrap();
    let insert = |time| queue.enqueue("past", 27, time, START);
    assert_eq!(insert(0), Err(Error::Invalid));
    assert_eq!(insert(START), Ok(State::Expired));
    assert_eq!(insert(END), Ok(State::Expired));
    assert!(queue.claim(START).unwrap().is_none());
    let cutoff = START + 17;
    queue.enqueue("time", 42, cutoff, START).unwrap();
    let lease = queue.claim(START).unwrap().unwrap();
    assert_eq!(lease.lease_until_ms, cutoff);
    assert_eq!(queue.ack(&lease, cutoff), Err(Error::Stale));
    assert_eq!(queue.retry(&lease, cutoff), Err(Error::Stale));
    assert_eq!(queue.status("time", cutoff), Ok(State::Expired));
    assert!(queue.claim(cutoff).unwrap().is_none());
}
