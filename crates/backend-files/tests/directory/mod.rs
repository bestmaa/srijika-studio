#![cfg(unix)]
use super::{Error, KEY, Local, OK, Provider, Temp};
use std::fs;
use std::os::unix::fs::{MetadataExt, symlink};
mod privacy;

#[test]
fn reject_links_and_never_follow_outside() {
    let tmp = Temp::new();
    let dir = Local::new(&tmp.0).unwrap();
    let file = tmp.0.join(KEY);
    let outside = tmp.0.join("another-file");
    fs::write(&outside, "secret").unwrap();
    symlink(&outside, &file).unwrap();
    assert_eq!(dir.metadata(KEY, &OK), Err(Error::FAILED));
    assert_eq!(dir.read(KEY, &mut Vec::new(), &OK), Err(Error::FAILED));
    assert_eq!(dir.delete(KEY, &OK), Err(Error::FAILED));
    assert_eq!(dir.create(KEY, &mut &b"X"[..], &OK), Err(Error::EXISTS));
    fs::remove_file(&file).unwrap();
    fs::hard_link(&outside, &file).unwrap();
    assert_eq!(dir.read(KEY, &mut Vec::new(), &OK), Err(Error::FAILED));
    assert_eq!(fs::read_to_string(outside).unwrap(), "secret");
}
