use super::{Local, Settings, fs};
use rusqlite::Connection;
use tempfile::{TempDir, tempdir};
mod migration;
pub(super) use migration::HASH;
pub(super) const LOCAL: &str = ".srijika/local-db";
pub(super) const LOCK: &str = ".srijika/local-db/owner.lock";
pub(super) fn fixture() -> TempDir {
    let temp = tempdir().unwrap();
    let root = temp.path();
    let config = r#"{"version":1,"driver":"sqlite"}"#;
    fs::write(root.join("srijika.database.json"), config).unwrap();
    let dir = root.join(LOCAL);
    fs::create_dir_all(&dir).unwrap();
    let db = Connection::open(dir.join("data.sqlite")).unwrap();
    migration::install(root, &db);
    temp
}
pub(super) fn open(temp: &TempDir) -> Local {
    Local::open(temp.path(), Settings::default()).unwrap()
}
