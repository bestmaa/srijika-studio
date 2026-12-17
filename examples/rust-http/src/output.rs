use http_body_util::Full;
use hyper::header::{CACHE_CONTROL, CONTENT_TYPE};
use hyper::{StatusCode, body::Bytes};
use srijika_service::{Failure, Reply};

pub type Response = hyper::Response<Full<Bytes>>;

pub fn failure(status: u16, message: &'static str) -> Response {
    encode(Failure::new(status, message).into())
}
pub fn encode(reply: Reply) -> Response {
    let empty = reply.status == 204;
    let data = if empty {
        Vec::new()
    } else {
        serde_json::to_vec(&reply.body).expect("JSON value")
    };
    let mut response = Response::new(Full::new(Bytes::from(data)));
    *response.status_mut() = StatusCode::from_u16(reply.status).expect("managed response status");
    response
        .headers_mut()
        .insert(CACHE_CONTROL, "private, no-store".parse().unwrap());
    if !empty {
        response
            .headers_mut()
            .insert(CONTENT_TYPE, "application/json".parse().unwrap());
    }
    response
}
