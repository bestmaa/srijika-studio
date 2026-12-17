use super::bind;
#[test]
fn needs_a_local_worker() {
    let root = tempfile::tempdir().unwrap();
    let external = tempfile::tempdir().unwrap();
    let file = external.path().join("worker.exe");
    std::fs::write(&file, "").unwrap();
    assert!(bind(root.path(), file.to_str().unwrap(), 300).is_err());
    assert!(bind(root.path(), "../worker.exe", 300).is_err());
    assert!(bind(root.path(), "missing.exe", 300).is_err());
}
#[cfg(unix)]
#[tokio::test]
async fn rechecks_the_executable_before_launch() {
    use std::os::unix::fs::symlink;
    let (dir, client) = super::start(600);
    symlink(".", dir.path().join("alias")).unwrap();
    assert!(bind(dir.path(), "alias/quote worker", 600).is_err());
    let path = dir.path().join("quote worker");
    assert!(bind(dir.path(), path.to_str().unwrap(), 600).is_err());
    std::fs::rename(&path, dir.path().join("moved")).unwrap();
    symlink("moved", path).unwrap();
    assert_eq!(super::quote(&client, 8).await.unwrap_err().status, 502);
    assert!(!dir.path().join("ready").exists());
}
