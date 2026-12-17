use super::{Error, KEY, Local, OK, Provider, Temp};
use std::io::{self, Read};
use std::panic::catch_unwind;

struct Aborted;
impl Read for Aborted {
    fn read(&mut self, _: &mut [u8]) -> io::Result<usize> {
        panic!("Stream aborted");
    }
}

#[test]
fn cleanup_never_removes_a_prior_commit() {
    let tmp = Temp::new();
    let dir = Local::new(&tmp.0).unwrap();
    let first = &mut &b"original"[..];
    dir.create(KEY, first, &OK).unwrap();
    let attempt = || dir.create(KEY, &mut Aborted, &OK);
    assert!(catch_unwind(attempt).is_err());
    let mut out = Vec::new();
    let metadata = dir.read(KEY, &mut out, &OK).unwrap();
    assert_eq!(metadata.size, 8);
    assert_eq!(out, b"original");
    let replacement = &mut &b"new"[..];
    assert_eq!(dir.create(KEY, replacement, &OK), Err(Error::EXISTS));
    dir.delete(KEY, &OK).unwrap();
    tmp.empty();
}
