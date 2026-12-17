use srijika_queue::{Config, Error, Local, Queue, State};
mod concurrency;
mod invalid;
mod restart;
mod timing;

const START: u64 = 1_800_000_000_000;
const END: u64 = START + 120_000;

#[test]
fn id_and_deadline_are_immutable() {
    let queue = Local::memory(Config::default()).unwrap();
    let enqueue = |value, deadline| queue.enqueue("ready", value, deadline, START);
    assert_eq!(enqueue(27, END), Ok(State::Pending));
    assert_eq!(enqueue(28, END), Err(Error::Conflict));
    assert_eq!(enqueue(27, END + 100), Ok(State::Pending));
    let job = queue.claim(START).unwrap().unwrap();
    assert_eq!(job.deadline_ms, END);
    assert_eq!(enqueue(27, END), Ok(State::Leased));
    assert_eq!(queue.ack(&job, START), Ok(State::Done));
    assert_eq!(queue.ack(&job, START), Err(Error::Stale));
    assert_eq!(enqueue(27, END), Ok(State::Done));
    assert_eq!(enqueue(29, END), Err(Error::Conflict));
    assert!(queue.claim(START).unwrap().is_none());
}
