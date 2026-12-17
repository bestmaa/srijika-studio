use super::{Connection, fs};
use std::path::Path;
const SCHEMA: &str = r#"{"orders":{"id":{"type":"uuid","primary":true},"flag":{"type":"boolean"},"time":{"type":"timestamp"},"owner":{"type":"integer"}},"items":{"parent":{"type":"uuid","references":"orders.id"}}}"#;
const TABLE: &str = "CREATE TABLE srijika_data_orders(id TEXT PRIMARY KEY NOT NULL DEFAULT 'dde5373e-c35e-42a2-b345-f13c64fbcfa4',flag INTEGER CHECK(flag IN (0,1)),time TEXT,owner INTEGER) STRICT; CREATE TABLE srijika_data_items(parent TEXT REFERENCES srijika_data_orders(id)) STRICT";
pub(crate) const HASH: &str = "1807a08ec45f999964454cc42662979cf61f3c163841aba5ed9894b5b0261d00";
pub(super) fn install(root: &Path, db: &Connection) {
    let dir = root.join("migrations/srijika/000001");
    fs::create_dir_all(&dir).unwrap();
    fs::write(dir.join("schema.json"), SCHEMA).unwrap();
    fs::write(dir.join("up.sql"), "schema").unwrap();
    fs::write(dir.join("sqlite.sql"), TABLE).unwrap();
    db.execute_batch(TABLE).unwrap();
    db.execute_batch("CREATE TABLE srijika_migrations(id TEXT PRIMARY KEY NOT NULL, checksum TEXT NOT NULL) STRICT").unwrap();
    db.execute("INSERT INTO srijika_migrations VALUES('000001',?1)", [HASH])
        .unwrap();
}
