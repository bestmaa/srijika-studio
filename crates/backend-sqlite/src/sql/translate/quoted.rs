use super::{Fault, Result};
pub(super) fn copy<'a>(input: &'a str, output: &mut String) -> Result<&'a str> {
    let mut source = input;
    if let Some(rest) = input.strip_prefix("\"srijika_data\".") {
        if !rest.starts_with('"') {
            return Err(Fault::Invalid);
        }
        source = rest;
        output.push_str("\"srijika_data_");
    } else {
        output.push(char::from(source.as_bytes()[0]));
    }
    let quote = char::from(source.as_bytes()[0]);
    let mut rest = &source[1..];
    loop {
        let index = rest.find(quote).ok_or(Fault::Invalid)?;
        output.push_str(&rest[..=index]);
        rest = &rest[index + 1..];
        let Some(next) = rest.strip_prefix(quote) else {
            return Ok(rest);
        };
        rest = next;
        output.push(quote);
    }
}
