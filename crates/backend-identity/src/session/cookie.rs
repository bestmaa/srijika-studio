use srijika_operations::Request;
pub(crate) fn token(req: &Request) -> Option<&str> {
    let cookie = req.headers.get("cookie")?;
    let mut tokens = cookie
        .split(';')
        .filter_map(|pair| pair.trim_start().strip_prefix("sj_session="));
    let candidate = tokens.next()?;
    if candidate.len() != 64 || tokens.next().is_some() {
        return None;
    }
    candidate
        .bytes()
        .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        .then_some(candidate)
}
