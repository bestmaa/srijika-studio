use super::{Fault, Result};
pub(super) fn convert(chunk: &str) -> Result<String> {
    if chunk.contains([';', '?', '@', '`', '[', ']'])
        || chunk.contains("--")
        || chunk.contains("/*")
    {
        return Err(Fault::Invalid);
    }
    for (offset, _) in chunk.match_indices('$') {
        if !matches!(chunk.as_bytes().get(offset + 1), Some(b'1'..=b'9')) {
            return Err(Fault::Invalid);
        }
    }
    Ok(chunk
        .replace("srijika_data.", "srijika_data_")
        .replace("srijika_meta.migrations", "srijika_migrations")
        .replace("jsonb_array_elements_text(", "json_each(")
        .replace("::jsonb", "")
        .replace("::text", "")
        .replace('$', "?")
        .replace(" ASC", " ASC NULLS LAST")
        .replace(" DESC", " DESC NULLS FIRST"))
}
