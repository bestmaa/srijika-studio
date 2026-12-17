use super::{Config, END, Error, Local, Queue, START, State};
mod cutoff;
mod expiration;
mod timeout;
mod worker;

#[test]
fn retries_respect_delay_across_restarts() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path().join("orders");
    let open = || Local::open(&dir, Config::default()).unwrap();
    let q = open();
    q.enqueue("notice", 27, END, START).unwrap();
    let first = q.claim(START).unwrap().unwrap();
    assert_eq!(q.retry(&first, START), Ok(State::Pending));
    drop(q);
    let q = open();
    assert!(q.claim(START + 999).unwrap().is_none());
    for attempt in 2..=3 {
        let now = START + (attempt - 1) * 1000;
        let next = q.claim(now).unwrap().unwrap();
        assert_eq!(next.attempt as u64, attempt);
        q.retry(&next, now).unwrap();
    }
    drop(q);
    let q = open();
    assert_eq!(q.status("notice", END), Ok(State::Exhausted));
    assert!(q.claim(END).unwrap().is_none());
}
