use super::{Config, END, Local, Queue, START, State};

#[test]
fn worker_interruption_consumes_attempts() {
    let queue = Local::memory(Config::default()).unwrap();
    queue.enqueue("notice", 27, END, START).unwrap();
    let mut now = START;
    for n in 1..=3 {
        let job = queue.claim(now).unwrap().unwrap();
        assert_eq!(job.attempt, n);
        now = job.lease_until_ms;
    }
    assert!(queue.claim(now).unwrap().is_none());
    assert_eq!(queue.status("notice", now), Ok(State::Exhausted));
    assert_eq!(queue.enqueue("notice", 27, END, now), Ok(State::Exhausted));
}
