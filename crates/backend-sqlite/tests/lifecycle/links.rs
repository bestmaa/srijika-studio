use super::super::LOCAL;
use super::{Fault, LOCK, Local, Settings, fixture};
use std::os::unix::fs::symlink;
#[test]
fn rejects_linked_sidecars_and_releases_lock() {
    let project = fixture();
    let root = project.path();
    let path = root.join(LOCAL).join("data.sqlite-wal");
    symlink(root.join("srijika.database.json"), path).unwrap();
    let fault = Local::open(root, Settings::default()).err();
    assert_eq!(fault, Some(Fault::Configuration));
    assert!(!root.join(LOCK).exists());
}
