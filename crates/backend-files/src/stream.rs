use crate::{Error, Metadata, Result};
use std::io::{Read, Write};
use std::sync::atomic::{AtomicBool, Ordering};
mod chunk;

pub fn check(cancel: &AtomicBool) -> Result<()> {
    (!cancel.load(Ordering::Acquire))
        .then_some(())
        .ok_or(Error::CANCELLED)
}

pub fn transfer(
    source: &mut dyn Read,
    sink: &mut dyn Write,
    limit: u64,
    cancel: &AtomicBool,
) -> Result<Metadata> {
    let mut size = 0;
    let mut buffer = [0; 65_536];
    loop {
        let data = chunk::next(source, &mut buffer, limit - size, cancel)?;
        if data.is_empty() {
            return chunk::finish(size, sink, cancel);
        }
        chunk::send(data, sink, cancel)?;
        size += data.len() as u64;
    }
}
