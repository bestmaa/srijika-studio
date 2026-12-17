use super::{quote, request, serve};
use serde_json::json;
use tokio::io::AsyncWriteExt;

#[tokio::test]
async fn accepts_only_matching_success_and_does_not_follow_redirects() {
    let (c, listener) = serve(1500).await;
    for status in [200, 302, 500, 201] {
        let reply = async {
            let (mut stream, _) = listener.accept().await.unwrap();
            let id = request::read(&mut stream).await;
            let mut body = json!({"version":1,"id":id,"output":{"cents":123}}).to_string();
            if status == 201 {
                body.push_str(&" ".repeat(65536));
            }
            let n = body.len();
            let raw = format!(
                "HTTP/1.1 {status} Test\r\nLocation: /again\r\nContent-Length: {n}\r\n\r\n{body}"
            );
            let _ = stream.write_all(raw.as_bytes()).await;
        };
        let (result, ()) = tokio::join!(quote(&c, 42), reply);
        if status == 200 {
            assert_eq!(result.unwrap()["cents"], 123);
        } else {
            assert_eq!(result.unwrap_err().status, 502);
        }
    }
}
