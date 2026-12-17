use super::{Database, Fault, LOCK, Local, Settings, fixture, fs, open};
mod changes;
mod drift;
#[cfg(unix)]
mod links;
mod readiness;
#[test]
fn lease_follows_last_handle_or_explicit_close() {
    let project = fixture();
    let lock = project.path().join(LOCK);
    let db = open(&project);
    let handle = db.clone();
    drop(db);
    assert!(lock.exists());
    let fail = Local::open(project.path(), Settings::default()).err();
    assert_eq!(fail, Some(Fault::Busy));
    drop(handle);
    assert!(!lock.exists());
    let db = open(&project);
    db.close();
    assert!(!lock.exists());
    let held = open(&project);
    fs::remove_file(&lock).unwrap();
    fs::write(&lock, "other").unwrap();
    drop(held);
    assert_eq!(fs::read_to_string(lock).unwrap(), "other");
}
