use crate::contract::Shape;
pub(super) fn name(s: &str) -> bool {
    s.len() <= 63
        && s.as_bytes().first().is_some_and(u8::is_ascii_lowercase)
        && s.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_')
}

pub(super) fn shape(fields: &Shape) -> bool {
    fields.len() <= 32
        && fields.iter().all(|(key, kind)| {
            name(key)
                && !matches!(key.as_str(), "constructor" | "prototype")
                && matches!(kind.as_str(), "integer" | "text" | "boolean")
        })
}

pub(super) fn custom(key: &str) -> bool {
    let Some((id, op)) = key.split_once('.') else {
        return false;
    };
    name(id)
        && !id.contains('-')
        && !matches!(op, "list" | "read" | "create" | "update" | "delete")
        && op.as_bytes().first().is_some_and(u8::is_ascii_lowercase)
        && op
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}
