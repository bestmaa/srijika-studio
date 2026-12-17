use super::{Error, KEY, Local, OK, Provider, Temp};
use std::io;
#[test]
fn configured_limits_apply_to_existing_objects() {
    let tmp = Temp::new();
    assert!(matches!(Local::with_limit(&tmp.0, 0), Err(Error::INVALID)));
    let dir = Local::with_limit(&tmp.0, 3).unwrap();
    let mut stream = io::repeat(0).take(90);
    assert_eq!(dir.create(KEY, &mut stream, &OK), Err(Error::SIZE));
    assert_eq!(stream.limit(), 86);
    tmp.empty();
    dir.create(KEY, &mut &b"123"[..], &OK).unwrap();
    let smaller = Local::with_limit(&tmp.0, 1).unwrap();
    let mut output = Vec::new();
    assert_eq!(smaller.metadata(KEY, &OK), Err(Error::SIZE));
    assert_eq!(smaller.read(KEY, &mut output, &OK), Err(Error::SIZE));
    assert!(output.is_empty());
    smaller.delete(KEY, &OK).unwrap();
    tmp.empty();
}
use std::io::Read;
