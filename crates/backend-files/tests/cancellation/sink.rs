use super::{AtomicBool, Error, KEY, Local, OK, Ordering, Provider, Temp};
use std::io::{self, Write};
struct Stop<'a>(&'a AtomicBool, usize);
impl Write for Stop<'_> {
    fn write(&mut self, chunk: &[u8]) -> io::Result<usize> {
        self.1 += chunk.len();
        self.0.store(true, Ordering::Release);
        Ok(chunk.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        panic!("Cancelled writer should not be flushed");
    }
}
#[test]
fn cancelled_download_stops_before_second_chunk() {
    let tmp = Temp::new();
    let dir = Local::new(&tmp.0).unwrap();
    dir.create(KEY, &mut vec![1; 90000].as_slice(), &OK)
        .unwrap();
    let flag = AtomicBool::new(false);
    let mut received = Stop(&flag, 0);
    assert_eq!(dir.read(KEY, &mut received, &flag), Err(Error::CANCELLED));
    assert_eq!(received.1, 65536);
    assert_eq!(dir.metadata(KEY, &OK).unwrap().size, 90000);
}
