use crate::{Error, Result};
pub(super) fn matches<'a>(template: &str, path: &'a str) -> Option<Option<&'a str>> {
    let mut segments = path.split('/');
    let mut id = None;
    for part in template.split('/') {
        let raw = segments.next()?;
        if part == ":id" && !raw.is_empty() {
            id = Some(raw)
        } else if part != raw {
            return None;
        }
    }
    segments.next().is_none().then_some(id)
}
pub(super) fn parse(raw: &str) -> Result<String> {
    let error = || Error::new(400, "Invalid record identifier.");
    let bytes = raw.as_bytes();
    let hex = |s: &[u8]| s.iter().all(u8::is_ascii_hexdigit);
    for (index, _) in raw.match_indices('%') {
        if !bytes.get(index + 1..index + 3).is_some_and(hex) {
            return Err(error());
        }
    }
    let decoded = percent_encoding::percent_decode_str(raw);
    Ok(decoded.decode_utf8().map_err(|_| error())?.into_owned())
}
