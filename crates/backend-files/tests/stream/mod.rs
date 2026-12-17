use super::{Error, OK};
use srijika_files::transfer;
use std::io::{self, Write};

struct Sink;
impl Write for Sink {
    fn write(&mut self, chunk: &[u8]) -> io::Result<usize> {
        Ok(chunk.len().min(2))
    }
    fn flush(&mut self) -> io::Result<()> {
        Err(io::Error::other("temporary private path"))
    }
}
#[test]
fn failed_destination_does_not_report_success() {
    let mut input = &b"abcdefgh"[..];
    assert_eq!(transfer(&mut input, &mut Sink, 20, &OK), Err(Error::FAILED));
    assert!(input.is_empty());
    let mut empty = &mut [][..];
    let mut input = &b"text"[..];
    assert_eq!(
        transfer(&mut input, &mut empty, 20, &OK),
        Err(Error::FAILED)
    );
}
