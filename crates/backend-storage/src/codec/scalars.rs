use super::value::DriverError;
use crate::Fault;
use chrono::{DateTime, Datelike, SecondsFormat, Utc};

pub(super) fn uuid(value: &str) -> Result<uuid::Uuid, Fault> {
    let id = uuid::Uuid::parse_str(value).map_err(|_| Fault::Invalid)?;
    if !id.to_string().eq_ignore_ascii_case(value) {
        return Err(Fault::Invalid);
    }
    Ok(id)
}

fn supported(time: DateTime<Utc>) -> bool {
    (0..=9999).contains(&time.year()) && time.timestamp_subsec_nanos() < 1_000_000_000
}

pub(super) fn timestamp(value: &str) -> Result<DateTime<Utc>, Fault> {
    let time = DateTime::parse_from_rfc3339(value)
        .map_err(|_| Fault::Invalid)?
        .to_utc();
    if value.as_bytes().get(10) != Some(&b'T') || !supported(time) {
        return Err(Fault::Invalid);
    }
    DateTime::from_timestamp_millis(time.timestamp_millis()).ok_or(Fault::Invalid)
}

pub(super) fn format(time: DateTime<Utc>) -> Result<String, DriverError> {
    if !supported(time) {
        return Err("Timestamp outside the supported range".into());
    }
    Ok(time.to_rfc3339_opts(SecondsFormat::Millis, true))
}
