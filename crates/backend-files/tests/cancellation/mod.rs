use super::{AtomicBool, Error, KEY, Local, OK, Provider, Temp};
use std::io::{self, Read};
use std::sync::atomic::Ordering;
mod sink;

struct Stop<'a>(&'a AtomicBool, u8);
impl Read for Stop<'_> {
    fn read(&mut self, chunk: &mut [u8]) -> io::Result<usize> {
        self.1 += 1;
        self.0.store(self.1 > 1, Ordering::Release);
        Ok(chunk.len())
    }
}
#[test]
fn interrupted_upload_and_cancelled_maintenance() {
    let tmp = Temp::new();
    let dir = Local::new(&tmp.0).unwrap();
    let flag = AtomicBool::new(false);
    let result = dir.create(KEY, &mut Stop(&flag, 0), &flag);
    assert_eq!(result, Err(Error::CANCELLED));
    tmp.empty();
    dir.create(KEY, &mut &b"text"[..], &OK).unwrap();
    assert_eq!(dir.delete(KEY, &flag), Err(Error::CANCELLED));
    assert_eq!(dir.metadata(KEY, &flag), Err(Error::CANCELLED));
    assert_eq!(dir.metadata(KEY, &OK).unwrap().size, 4);
}
