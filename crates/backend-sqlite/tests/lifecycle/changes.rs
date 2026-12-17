use super::{Fault, LOCK, Local, Settings, fixture};
use crate::LOCAL;
use rusqlite::Connection;
#[test]
fn reject_drift_and_keep_local_data() {
    let project = fixture();
    let root = project.path();
    let path = root.join(LOCAL).join("data.sqlite");
    let db = Connection::open(path).unwrap();
    db.execute("ALTER TABLE srijika_data_orders DROP COLUMN time", [])
        .unwrap();
    let issue = Local::open(root, Settings::default()).err();
    assert_eq!(issue, Some(Fault::Drift));
    assert!(!root.join(LOCK).exists());
    db.execute("INSERT INTO srijika_data_orders DEFAULT VALUES", [])
        .unwrap();
}
