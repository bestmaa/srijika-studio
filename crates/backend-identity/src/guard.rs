use srijika_operations::{Error, Request, Result};
pub(crate) fn check(request: &Request, origin: &str, module: bool) -> Result<()> {
    if request.method == "GET" {
        return Ok(());
    }
    let h = &request.headers;
    let bad = h.get("origin").is_some_and(|v| v != origin);
    if bad && (module || h.contains_key("cookie")) {
        let message = if module {
            "Invalid request."
        } else {
            "Origin denied."
        };
        return Err(Error::new(403, message));
    }
    if module && request.method == "POST" {
        let kind = h.get("content-type").and_then(|s| s.split(';').next());
        if kind != Some("application/json") {
            return Err(Error::new(415, "Invalid request."));
        }
        if !request.body.is_object() {
            return Err(Error::new(400, "Invalid request."));
        }
    }
    Ok(())
}
