use super::Value;

pub(super) fn allowed(value: &Value, level: u8) -> bool {
    if level > 32 {
        return false;
    }
    match value {
        Value::Array(items) => items.iter().all(|child| allowed(child, level + 1)),
        Value::Object(items) => items.values().all(|child| allowed(child, level + 1)),
        _ => true,
    }
}
