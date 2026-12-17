use axum::body::to_bytes;
mod payload;
use srijika_operations::{Error, Request, Result};
mod headers;
pub async fn parse(req: axum::extract::Request) -> Result<Request> {
    let (parts, stream) = req.into_parts();
    let method = parts.method.to_string();
    let path = parts
        .uri
        .path_and_query()
        .ok_or_else(Error::invalid)?
        .to_string();
    let headers = headers::collect(&parts.headers)?;
    let bytes = to_bytes(stream, 1024 * 1024)
        .await
        .map_err(|_| Error::new(413, "Request too large."))?;
    let body = payload::parse(&method, &headers, &bytes)?;
    Ok(Request {
        method,
        path,
        headers,
        body,
    })
}
