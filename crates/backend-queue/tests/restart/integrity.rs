use super::{Config, END, Local, Queue, START};
use serde_json::Value;
use std::fs;

#[test]
fn reject_duplicate_ids_and_tokens_in_snapshots() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path().join("jobs");
    let file = dir.join("queue.json");
    let config = Config {
        concurrency: 2,
        ..Config::default()
    };
    let q = Local::open(&dir, config).unwrap();
    for key in ["first", "second"] {
        q.enqueue(key, 27, END, START).unwrap();
        q.claim(START).unwrap().unwrap();
    }
    drop(q);
    let original: Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
    for field in ["id", "phase"] {
        let mut changed = original.clone();
        changed["jobs"][1][field] = original["jobs"][0][field].clone();
        fs::write(&file, serde_json::to_vec(&changed).unwrap()).unwrap();
        assert!(Local::<i32>::open(&dir, config).is_err());
    }
}
