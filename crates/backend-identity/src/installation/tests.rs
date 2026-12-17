use super::Installation;
use std::fs;
use std::os::unix::fs::{PermissionsExt, symlink};
#[test]
fn rejects_redirected_shared_or_readable_proofs() {
    let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    fs::create_dir(&root).unwrap();
    let install = Installation(Some(root.clone()));
    let dir = root.join(".srijika");
    symlink(&root, &dir).unwrap();
    assert!(install.ensure().is_err());
    fs::remove_file(&dir).unwrap();
    install.ensure().unwrap();
    let path = dir.join("owner-setup.txt");
    let code = fs::read_to_string(&path).unwrap();
    assert!(install.verify(&code).is_ok());
    fs::hard_link(&path, root.join("copy")).unwrap();
    assert!(install.verify(&code).is_err());
    fs::remove_file(&path).unwrap();
    symlink(root.join("copy"), &path).unwrap();
    assert!(install.verify(&code).is_err());
    fs::remove_file(&path).unwrap();
    fs::rename(root.join("copy"), &path).unwrap();
    fs::set_permissions(&path, fs::Permissions::from_mode(0o644)).unwrap();
    assert!(install.verify(&code).is_err());
    fs::remove_dir_all(root).unwrap();
}
