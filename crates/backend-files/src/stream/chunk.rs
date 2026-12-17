use super::{AtomicBool, Error, Read, Result, Write, check};
use std::io::{self, ErrorKind};
mod incoming;
pub(super) use incoming::{finish, next};
fn attempt<T>(flag: &AtomicBool, mut task: impl FnMut() -> io::Result<T>) -> Result<T> {
    loop {
        check(flag)?;
        let outcome = task();
        check(flag)?;
        match outcome {
            Err(e) if e.kind() == ErrorKind::Interrupted => continue,
            _ => return outcome.map_err(|_| Error::FAILED),
        }
    }
}
pub(super) fn send(mut data: &[u8], sink: &mut dyn Write, flag: &AtomicBool) -> Result<()> {
    while !data.is_empty() {
        let n = attempt(flag, || sink.write(data))?;
        if n == 0 {
            return Err(Error::FAILED);
        }
        data = data.get(n..).ok_or(Error::FAILED)?;
    }
    Ok(())
}
