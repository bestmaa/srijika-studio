use super::{Error, KEY, Local, MetadataExt, OK, Provider, Temp, fs, symlink};
use std::os::unix::fs::PermissionsExt;

#[test]
fn private_modes_and_directories() {
    let tmp = Temp::new();
    let dir = Local::new(&tmp.0).unwrap();
    dir.create(KEY, &mut &b"hello"[..], &OK).unwrap();
    let object = tmp.0.join(KEY);
    assert_eq!(fs::metadata(&tmp.0).unwrap().mode() & 0o777, 0o700);
    assert_eq!(fs::metadata(&object).unwrap().mode() & 0o777, 0o600);
    let link = tmp.0.join("alias");
    symlink(&tmp.0, &link).unwrap();
    assert!(Local::new(&link.join("")).is_err());
    assert!(Local::new(&link.join("child")).is_err());
    fs::set_permissions(&object, fs::Permissions::from_mode(0o644)).unwrap();
    assert_eq!(dir.metadata(KEY, &OK), Err(Error::FAILED));
    fs::set_permissions(&tmp.0, fs::Permissions::from_mode(0o755)).unwrap();
    assert_eq!(dir.delete(KEY, &OK), Err(Error::FAILED));
    assert!(Local::new(&tmp.0).is_err());
}
