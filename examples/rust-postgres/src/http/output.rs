use axum::{body::Body, response::Response};
use srijika_identity::Outcome;
use srijika_operations::Error;
pub fn failure(status: u16, message: &str) -> Response {
    encode(Outcome::new(Error::new(status, message).into()))
}
pub fn encode(Outcome { reply, cookie }: Outcome) -> Response {
    let mut response = Response::builder()
        .status(reply.status)
        .header("cache-control", "private, no-store");
    if let Some(cookie) = cookie {
        response = response.header("set-cookie", cookie);
    }
    let body = if reply.status == 204 {
        Body::empty()
    } else {
        response = response.header("content-type", "application/json");
        Body::from(serde_json::to_vec(&reply.body).expect("JSON value"))
    };
    response.body(body).expect("managed response status")
}
