use super::{Field, Value};

pub(super) fn valid_uuid(raw: &str) -> bool {
    uuid::Uuid::parse_str(raw).is_ok_and(|id| id.to_string().eq_ignore_ascii_case(raw))
}

pub(super) fn valid_time(raw: &str) -> bool {
    use chrono::Datelike;
    raw.as_bytes().get(10) == Some(&b'T')
        && chrono::DateTime::parse_from_rfc3339(raw).is_ok_and(|v| {
            v.timestamp_subsec_nanos() < 1_000_000_000 && (0..=9999).contains(&v.to_utc().year())
        })
}

pub(crate) fn same(left: &Value, right: &Value) -> bool {
    left == right || (left.is_number() && left.as_f64() == right.as_f64())
}

pub(crate) fn filter(field: &Field, raw: &str) -> Value {
    let value = match field.kind.as_str() {
        "integer" if !raw.starts_with('+') => raw.parse::<i32>().ok().map(Value::from),
        "boolean" => raw.parse::<bool>().ok().map(Value::from),
        _ => None,
    };
    value.unwrap_or_else(|| raw.into())
}
