use axum::{body::Body, response::Response};
use srijika_operations::Reply;
pub fn encode(reply: Reply) -> Response {
    let mut response = Response::builder()
        .status(reply.status)
        .header("cache-control", "private, no-store");
    let body = if reply.status == 204 {
        Body::empty()
    } else {
        response = response.header("content-type", "application/json");
        Body::from(serde_json::to_vec(&reply.body).expect("JSON value"))
    };
    response.body(body).expect("managed response status")
}
