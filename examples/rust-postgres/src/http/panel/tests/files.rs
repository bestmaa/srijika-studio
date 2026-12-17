use super::super::files::load;
use std::{env, fs};
#[test]
fn checked_files_are_snapshotted_before_listening() {
    let dir = env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    fs::create_dir(&dir).unwrap();
    let cfg = br#"{"version":1,"mount":"/desk","brand":"Shop"}"#;
    fs::write(dir.join("admin.json"), cfg).unwrap();
    fs::write(dir.join("admin.js"), b"script").unwrap();
    fs::write(dir.join("index.html"), b"index").unwrap();
    assert!(load(&dir).is_none());
    let path = dir.join("admin.css");
    fs::write(&path, b"style").unwrap();
    let panel = load(&dir).unwrap();
    fs::write(&path, vec![0; 1024 * 1024 + 1]).unwrap();
    assert_eq!(panel.style.as_ref(), b"style");
    assert!(load(&dir).is_none());
    fs::write(&path, [255]).unwrap();
    assert!(load(&dir).is_none());
    #[cfg(unix)]
    {
        fs::remove_file(&path).unwrap();
        std::os::unix::fs::symlink("admin.js", &path).unwrap();
        assert!(load(&dir).is_none());
    }
    fs::remove_dir_all(&dir).unwrap();
}
