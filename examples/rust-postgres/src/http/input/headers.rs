use axum::http::HeaderMap;
use srijika_operations::Error as Failure;
use std::collections::BTreeMap;

pub fn collect(input: &HeaderMap) -> Result<BTreeMap<String, String>, Failure> {
    let mut headers = BTreeMap::new();
    for name in input.keys() {
        let mut values = Vec::new();
        for value in input.get_all(name) {
            values.push(value.to_str().map_err(|_| Failure::invalid())?);
        }
        let key = name.as_str();
        if values.len() > 1
            && matches!(
                key,
                "authorization" | "content-type" | "host" | "content-length"
            )
        {
            return Err(Failure::invalid());
        }
        let separator = if key == "cookie" { "; " } else { ", " };
        headers.insert(key.to_owned(), values.join(separator));
    }
    Ok(headers)
}
