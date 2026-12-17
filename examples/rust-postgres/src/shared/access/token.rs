use srijika_operations::Request;
pub(super) fn actor(request: &Request) -> Option<&'static str> {
    let token = request
        .headers
        .get("authorization")?
        .strip_prefix("Bearer ")?;
    if token.is_empty() {
        return None;
    }
    let mut roles = ["reader", "editor", "scoped"].into_iter().filter(|role| {
        let key = format!("SRIJIKA_{}_TOKEN", role.to_ascii_uppercase());
        std::env::var(key).is_ok_and(|value| value == token)
    });
    let role = roles.next()?;
    roles.next().is_none().then_some(role)
}
