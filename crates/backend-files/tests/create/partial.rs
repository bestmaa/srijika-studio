use super::{Error, KEY, Local, OK, Provider, Temp};
use std::io::{self, Read};
struct Broken<'a>(&'a Local, usize);
impl Read for Broken<'_> {
    fn read(&mut self, bytes: &mut [u8]) -> io::Result<usize> {
        assert_eq!(self.0.metadata(KEY, &OK), Err(Error::MISSING));
        assert!(bytes.len() <= 65536);
        self.1 += 1;
        match self.1 {
            1 => Err(io::ErrorKind::Interrupted.into()),
            2 => Ok(bytes.len()),
            _ => Err(io::Error::other("sensitive provider detail")),
        }
    }
}
#[test]
fn failed_reader_never_publishes_a_partial_or_leaks_its_error() {
    let tmp = Temp::new();
    let dir = Local::new(&tmp.0).unwrap();
    let mut source = Broken(&dir, 0);
    let failure = dir.create(KEY, &mut source, &OK).unwrap_err();
    assert_eq!(source.1, 3);
    assert_eq!(failure.status, 503);
    assert!(!format!("{failure:?} {failure}").contains("sensitive"));
    tmp.empty();
}
