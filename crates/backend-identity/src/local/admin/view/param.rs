use super::Request;
pub(super) fn get(request: &Request, key: &str) -> Option<String> {
    request
        .params()
        .find(|(k, _)| k == key)
        .map(|(_, v)| v)
        .filter(|s| !s.is_empty())
}
