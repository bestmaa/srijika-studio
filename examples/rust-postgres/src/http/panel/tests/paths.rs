use super::{request, sample, to_bytes};
#[tokio::test]
async fn nested_routes_and_only_published_files() {
    let panel = sample();
    assert!(request(&panel, "GET", "/desktop").is_none());
    for (path, expected) in [
        ("/desk", "index"),
        ("/desk/", "index"),
        ("/desk/orders/a-1?q=tea", "index"),
        ("/desk/admin.js", "js"),
        ("/desk/admin.json", "json"),
        ("/desk/admin.css", "style"),
    ] {
        let reply = request(&panel, "GET", path).unwrap();
        assert_eq!(reply.status(), 200);
        assert_eq!(reply.headers()["cache-control"], "private, no-store");
        assert_eq!(reply.headers()["x-content-type-options"], "nosniff");
        let csp = reply.headers()["content-security-policy"].to_str().unwrap();
        assert!(csp.contains("script-src 'self'"));
        assert_eq!(to_bytes(reply.into_body(), 10).await.unwrap(), expected);
        let head = request(&panel, "HEAD", path).unwrap();
        assert_eq!(head.headers()["content-length"], expected.len().to_string());
        assert!(to_bytes(head.into_body(), 10).await.unwrap().is_empty());
    }
}
