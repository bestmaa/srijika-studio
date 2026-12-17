#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Config {
    version: u8,
    mount: String,
    brand: String,
}
pub(super) fn mount(data: &[u8]) -> Option<String> {
    if data.iter().find(|b| !b.is_ascii_whitespace()) != Some(&b'{') {
        return None;
    }
    let cfg: Config = serde_json::from_slice(data).ok()?;
    let path = cfg.mount.strip_prefix('/')?;
    let valid = |c: u8| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-';
    let segment = |s: &str| !s.is_empty() && s.bytes().all(valid);
    let blank = |c: char| c.is_whitespace() || c == '\u{feff}';
    if cfg.version != 1
        || cfg.mount.len() > 160
        || matches!(path.split('/').next(), Some("api" | "readyz"))
        || !path.split('/').all(segment)
        || !(1..=120).contains(&cfg.brand.chars().count())
        || cfg.brand.chars().all(blank)
        || cfg.brand.chars().any(char::is_control)
    {
        return None;
    }
    Some(cfg.mount)
}
