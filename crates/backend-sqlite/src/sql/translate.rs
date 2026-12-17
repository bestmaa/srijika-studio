use super::{Fault, Result};
mod plain;
mod quoted;
// Only translate the generated SQL vocabulary. Copy quoted values and identifiers intact.
pub(super) fn adapt(source: &str) -> Result<String> {
    let sql = source.trim();
    let verb = sql
        .split_ascii_whitespace()
        .next()
        .unwrap_or_default()
        .to_ascii_uppercase();
    if !matches!(verb.as_str(), "SELECT" | "INSERT" | "UPDATE" | "DELETE") || sql.contains('\0') {
        return Err(Fault::Invalid);
    }
    let mut input = sql.strip_suffix(" FOR UPDATE").unwrap_or(sql);
    let mut output = String::with_capacity(sql.len());
    while !input.is_empty() {
        if input.starts_with(['\'', '"']) {
            input = quoted::copy(input, &mut output)?;
        } else {
            let size = input.find(['\'', '"']).unwrap_or(input.len());
            let (chunk, rest) = input.split_at(size);
            output.push_str(&plain::convert(chunk)?);
            input = rest;
        }
    }
    Ok(output)
}
