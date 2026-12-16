use super::{Host, Request, Response, State, serve};
use axum::http::HeaderValue;
use serde_json::json;
use std::{io::Write, time::Instant};
use uuid::Uuid;

pub async fn handle(state: State<Host>, request: Request) -> Response {
    let start = Instant::now();
    let id = Uuid::new_v4().to_string();
    let mut response = serve(state, request).await;
    let value = HeaderValue::from_str(&id).expect("ASCII request ID");
    response.headers_mut().insert("x-request-id", value);
    let event = json!({
        "request_id": id,
        "status": response.status().as_u16(),
        "duration_ms": start.elapsed().as_millis(),
    });
    let _ = writeln!(std::io::stderr().lock(), "{event}");
    response
}
