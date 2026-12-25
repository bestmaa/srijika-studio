use super::{quote, request, serve};
use serde_json::Value;
use tokio::io::AsyncWriteExt;

#[tokio::test]
async fn validates_shared_wire_responses() {
    let path = "../../tests/fixtures/backend/gateway-responses.json";
    let cases = std::fs::read(path).unwrap();
    let (client, listener) = serve(2000).await;
    for case in serde_json::from_slice::<Vec<Value>>(&cases).unwrap() {
        let reply = async {
            let (mut stream, _) = listener.accept().await.unwrap();
            let id = request::read(&mut stream).await;
            let body = case["body"].as_str().unwrap().replace("ticket", &id);
            let size = body.len();
            let raw = format!("HTTP/1.1 200 OK\r\nContent-Length: {size}\r\n\r\n{body}");
            stream.write_all(raw.as_bytes()).await.unwrap();
        };
        let (result, ()) = tokio::join!(quote(&client, 42), reply);
        if case["cents"].is_null() {
            assert_eq!(result.unwrap_err().status, 502);
        } else {
            assert_eq!(result.unwrap()["cents"], case["cents"]);
        }
    }
}
