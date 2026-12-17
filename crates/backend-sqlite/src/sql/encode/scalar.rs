use super::{Fault, Result, SecondsFormat};
use chrono::{DateTime, Datelike};
pub(crate) fn uuid(value: &str) -> Result<String> {
    let id = uuid::Uuid::parse_str(value)
        .map_err(|_| Fault::Invalid)?
        .to_string();
    id.eq_ignore_ascii_case(value)
        .then_some(id)
        .ok_or(Fault::Invalid)
}
pub(crate) fn timestamp(raw: &str, precision: SecondsFormat) -> Result<String> {
    let time = DateTime::parse_from_rfc3339(raw)
        .map_err(|_| Fault::Invalid)?
        .to_utc();
    let fraction = raw.split_once('.').map_or(0, |(_, tail)| {
        tail.bytes().take_while(u8::is_ascii_digit).count()
    });
    if fraction > 6
        || raw.as_bytes().get(10) != Some(&b'T')
        || !(0..=9999).contains(&time.year())
        || time.timestamp_subsec_nanos() >= 1_000_000_000
    {
        return Err(Fault::Invalid);
    }
    Ok(time.to_rfc3339_opts(precision, true))
}
