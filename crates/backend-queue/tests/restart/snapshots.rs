use super::{Config, END, Error, Local, Queue, START, State};
use std::fs;

#[test]
fn a_failed_snapshot_is_not_reported_as_committed() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path().join("orders");
    let state = dir.join("queue.json");
    let backup = dir.join("prior");
    let open = || Local::open(&dir, Config::default());
    let q = open().unwrap();
    q.enqueue("accepted", 1, END, START).unwrap();
    fs::rename(&state, &backup).unwrap();
    fs::create_dir(&state).unwrap();
    assert!(matches!(q.claim(START), Err(Error::Unavailable)));
    assert_eq!(q.status("accepted", START), Err(Error::Unavailable));
    drop(q);
    fs::remove_dir(&state).unwrap();
    fs::rename(&backup, &state).unwrap();
    assert_eq!(
        open().unwrap().status("accepted", START),
        Ok(State::Pending)
    );
    fs::write(&state, b"invalid state").unwrap();
    assert!(matches!(open(), Err(Error::Unavailable)));
    assert_eq!(fs::read(&state).unwrap(), b"invalid state");
}
