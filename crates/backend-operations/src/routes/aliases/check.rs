use super::{Alias, Endpoint};
fn valid_part(part: &str) -> bool {
    part == ":id"
        || (part.starts_with(|c: char| c.is_ascii_alphanumeric())
            && part
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"-_".contains(&c)))
}
fn overlaps(left: &str, right: &str) -> bool {
    let a = left.split('/');
    let b = right.split('/');
    a.clone().count() == b.clone().count()
        && a.zip(b).all(|(x, y)| x == y || x == ":id" || y == ":id")
}
pub(super) fn valid(alias: &Alias, target: &Endpoint, routes: &[Endpoint]) -> bool {
    let Some(path) = alias.path.strip_prefix("/api/") else {
        return false;
    };
    let mut parts = path.split('/');
    let count = parts.clone().filter(|p| *p == ":id").count();
    alias.method == target.method()
        && !path.starts_with(':')
        && parts.all(valid_part)
        && count == usize::from(target.path().contains("/:id"))
        && !routes
            .iter()
            .any(|r| r.method() == alias.method && overlaps(r.path(), &alias.path))
}
