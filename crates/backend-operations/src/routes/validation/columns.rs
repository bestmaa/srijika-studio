use crate::{Field, Resource};
pub(super) fn identifier(key: &str) -> bool {
    key.len() <= 63
        && key.as_bytes().first().is_some_and(u8::is_ascii_lowercase)
        && key
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'_')
}
pub(super) fn scalar(f: &Field) -> bool {
    matches!(
        f.kind.as_str(),
        "uuid" | "text" | "integer" | "boolean" | "timestamp"
    )
}
pub(super) fn valid(r: &Resource) -> bool {
    r.fields.contains_key("id")
        && r.fields.iter().all(|(k, f)| {
            let primary = f.primary && f.kind == "uuid" && !f.private && !f.writable;
            let protected = f.private && (f.filter || f.sort || f.writable);
            identifier(k) && scalar(f) && !protected && if k == "id" { primary } else { !f.primary }
        })
}
