use super::{Bytes, Response};
use axum::body::Body;
const POLICY: &str = "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; form-action 'self'";
pub(super) fn encode(head: bool, asset: Option<(&str, &Bytes)>) -> Response {
    let (status, kind, bytes) = match asset {
        Some((kind, body)) => (200, kind, body.clone()),
        None => (404, "text/plain", Bytes::new()),
    };
    Response::builder()
        .status(status)
        .header("cache-control", "private, no-store")
        .header("x-content-type-options", "nosniff")
        .header("referrer-policy", "no-referrer")
        .header("content-security-policy", POLICY)
        .header("content-type", kind)
        .header("content-length", bytes.len())
        .body(if head {
            Body::empty()
        } else {
            Body::from(bytes)
        })
        .expect("fixed admin response headers")
}
