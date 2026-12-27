use super::{Bytes, Panel, Request, Response};
use axum::body::{Body, to_bytes};
mod config;
mod files;
mod paths;

fn request(panel: &Panel, method: &str, path: &str) -> Option<Response> {
    let builder = Request::builder().method(method).uri(path);
    panel.serve(&builder.body(Body::empty()).unwrap())
}
fn sample() -> Panel {
    Panel {
        mount: "/desk".into(),
        config: Bytes::from_static(b"json"),
        html: Bytes::from_static(b"index"),
        style: Bytes::from_static(b"style"),
        panels: None,
        script: Bytes::from_static(b"js"),
    }
}
#[test]
fn only_clean_pages_and_safe_methods() {
    let panel = sample();
    let call = |method, path| request(&panel, method, path).unwrap().status();
    for path in ["/desk/../owner", "/desk/%2e", "/desk/a/b.js", "/desk//q"] {
        assert_eq!(call("GET", path), 404);
    }
    assert_eq!(call("POST", "/desk"), 404);
}
