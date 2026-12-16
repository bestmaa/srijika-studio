use super::Endpoint;
pub(super) fn public(routes: &[Endpoint], reference: &str) -> bool {
    let Some((r, k)) = reference.split_once('.') else {
        return false;
    };
    routes
        .iter()
        .any(|e| e.resource.id == r && e.resource.fields.get(k).is_some_and(|f| !f.private))
}
