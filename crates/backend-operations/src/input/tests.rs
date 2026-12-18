mod hooks;
use serde_json::{Value, json};
use std::task::{Context, Waker};

const MODEL: &str = r#"[{"id":"orders",
"fields":{"id":{"type":"uuid","primary":true},"note":{"type":"text","writable":true}}, "operations":{
"read":{"method":"GET","path":"/api/orders/:id","policy":"staff","success":200},
"delete":{"method":"DELETE","path":"/api/orders/:id","policy":"staff","success":204},
"create":{"method":"POST","path":"/api/orders","policy":"staff","success":201},
"update":{"method":"PATCH","path":"/api/orders/:id","policy":"staff","success":200}
}}]"#;

#[test]
fn direct_calls_expose_only_http_operation_input_to_both_hooks() {
    let body = json!({"note": "draft"});
    let order = "/api/orders/53eb7c6a-daea-4a9a-9fe0-af59dbfe3164";
    for (method, path, expected) in [
        ("GET", order, Value::Null),
        ("DELETE", order, Value::Null),
        ("POST", "/api/orders", body.clone()),
        ("PATCH", order, body.clone()),
    ] {
        let raw = json!({"method":method, "path":path, "body":body});
        let request = serde_json::from_value(raw).unwrap();
        let api = crate::Service::new(hooks::Db, hooks::Probe(expected), MODEL).unwrap();
        let mut task = std::pin::pin!(api.dispatch(request));
        let result = task.as_mut().poll(&mut Context::from_waker(Waker::noop()));
        assert!(matches!(result, std::task::Poll::Ready(r) if r.status == 403));
    }
}
