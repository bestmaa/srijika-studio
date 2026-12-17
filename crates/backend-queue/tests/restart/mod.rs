use super::{Config, END, Error, Local, Queue, START, State};
mod fencing;
mod integrity;
mod owner;
mod snapshots;

#[test]
fn restores_pending_jobs_and_excludes_another_writer() {
    let root = tempfile::tempdir().unwrap();
    let dir = root.path().join("jobs");
    let config = Config::default();
    let open = || Local::open(&dir, config);
    let queue = open().unwrap();
    queue.enqueue("pending", 27, END, START).unwrap();
    assert!(matches!(open(), Err(Error::Unavailable)));
    drop(queue);
    let mut changed = config;
    changed.max_attempts = 5;
    assert!(Local::<u32>::open(&dir, changed).is_err());
    assert!(Local::<String>::open(&dir, config).is_err());
    let q = open().unwrap();
    assert_eq!(q.enqueue("pending", 99, END, START), Err(Error::Conflict));
    assert_eq!(q.enqueue("pending", 27, END + 1, START), Ok(State::Pending));
    let job = q.claim(START).unwrap().unwrap();
    assert_eq!((job.payload, job.attempt, job.deadline_ms), (27, 1, END));
    q.ack(&job, START).unwrap();
    drop(q);
    assert_eq!(open().unwrap().status("pending", START), Ok(State::Done));
}
