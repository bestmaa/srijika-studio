use super::{Config, END, Error, Local, Queue, START, State};

#[test]
fn stop_intake_finish_current_and_resume_pending() {
    let root = tempfile::tempdir().unwrap();
    let dir = root.path().join("jobs");
    let open = || Local::open(&dir, Config::default()).unwrap();
    let q = open();
    q.enqueue("one", 1, END, START).unwrap();
    q.enqueue("two", 2, END, START).unwrap();
    let first = q.claim(START).unwrap().unwrap();
    assert_eq!(q.shutdown(START), Ok(false));
    assert!(matches!(q.claim(START), Err(Error::Closed)));
    assert_eq!(q.enqueue("new", 3, END, START), Err(Error::Closed));
    assert_eq!(q.ack(&first, START), Ok(State::Done));
    assert_eq!(q.shutdown(START), Ok(true));
    drop(q);
    let resumed = open();
    assert_eq!(resumed.status("one", START), Ok(State::Done));
    assert_eq!(resumed.claim(START).unwrap().unwrap().id, "two");
    assert!(resumed.shutdown(END).unwrap());
    assert_eq!(resumed.status("two", END), Ok(State::Expired));
}
