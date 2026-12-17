use super::{AtomicBool, Error, Read, Result, attempt};
pub(crate) fn finish(
    size: u64,
    sink: &mut dyn super::Write,
    flag: &AtomicBool,
) -> Result<crate::Metadata> {
    if size == 0 {
        return Err(Error::SIZE);
    }
    attempt(flag, || sink.flush())?;
    Ok(crate::Metadata { size })
}
pub(crate) fn next<'a>(
    reader: &mut dyn Read,
    buffer: &'a mut [u8],
    remaining: u64,
    flag: &AtomicBool,
) -> Result<&'a [u8]> {
    let end = remaining.saturating_add(1).min(buffer.len() as u64) as usize;
    let count = attempt(flag, || reader.read(&mut buffer[..end]))?;
    if count > end {
        return Err(Error::FAILED);
    }
    if count as u64 > remaining {
        return Err(Error::SIZE);
    }
    Ok(&buffer[..count])
}
