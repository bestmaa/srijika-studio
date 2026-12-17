use super::{Config, END, Error, Local, Queue, START, State};
use srijika_queue::run_one;
use std::cell::Cell;

#[test]
fn retry_after_handler_failure_and_reject_late_ack() {
    let q = Local::memory(Config::default()).unwrap();
    q.enqueue("ready", 27, END, START).unwrap();
    let clock = Cell::new(START);
    let now = || clock.get();
    let first = run_one(&q, now, |_| Err(Error::Unavailable));
    assert_eq!(first, Ok(Some(State::Pending)));
    clock.set(START + 1000);
    let second = run_one(&q, now, |job| {
        clock.set(job.lease_until_ms);
        Ok(())
    });
    assert_eq!(second, Err(Error::Stale));
    let third = run_one(&q, now, |job| {
        assert_eq!(job.attempt, 3);
        Ok(())
    });
    assert_eq!(third, Ok(Some(State::Done)));
}
