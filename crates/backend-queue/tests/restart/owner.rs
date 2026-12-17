use super::{Config, END, Error, Local, Queue, START, State};
use std::fs;

#[test]
fn pending_temp_cannot_erase_or_replace_a_committed_snapshot() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path().join("queue");
    let open = || Local::open(&dir, Config::default());
    let q = open().unwrap();
    q.enqueue("accepted", 1, END, START).unwrap();
    drop(q);
    fs::write(dir.join(".incomplete.pending"), b"invalid").unwrap();
    assert_eq!(
        open().unwrap().status("accepted", START),
        Ok(State::Pending)
    );
    fs::remove_file(dir.join("queue.json")).unwrap();
    assert!(matches!(open(), Err(Error::Unavailable)));
    assert!(!dir.join("queue.json").exists());
}
