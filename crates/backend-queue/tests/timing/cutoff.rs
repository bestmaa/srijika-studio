use super::{Config, Local, Queue, START, State};
#[test]
fn no_retries_can_start_at_or_after_the_deadline() {
    let q = Local::memory(Config::default()).unwrap();
    q.enqueue("notice", 27, START + 1000, START).unwrap();
    let job = q.claim(START).unwrap().unwrap();
    assert_eq!(q.retry(&job, START), Ok(State::Expired));
    assert!(q.claim(START + 1000).unwrap().is_none());
}
