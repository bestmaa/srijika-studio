use super::{Fault, LOCK, Local, Settings, fixture, fs};
#[test]
fn require_explicit_config_and_applied_local_history() {
    let project = fixture();
    let root = project.path();
    let check = || Local::open(root, Settings::default()).err();
    let folder = root.join("migrations/srijika");
    fs::create_dir(folder.join("000002")).unwrap();
    assert_eq!(check(), Some(Fault::Drift));
    fs::remove_dir(folder.join("000002")).unwrap();
    fs::write(folder.join("000001/sqlite.sql"), "changed").unwrap();
    assert_eq!(check(), Some(Fault::Drift));
    assert!(!root.join(LOCK).exists());
    fs::remove_file(root.join("srijika.database.json")).unwrap();
    assert_eq!(check(), Some(Fault::Configuration));
}
