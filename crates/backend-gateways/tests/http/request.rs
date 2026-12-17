mod identity;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, BufReader};
use tokio::net::TcpStream;
pub(super) async fn read(stream: &mut TcpStream) -> String {
    let mut reader = BufReader::new(stream);
    let mut length = 0;
    let mut auth = false;
    let mut head = String::new();
    reader.read_line(&mut head).await.unwrap();
    assert_eq!(head, "POST /quote?shop=1 HTTP/1.1\r\n");
    loop {
        head.clear();
        assert!(reader.read_line(&mut head).await.unwrap() > 0);
        if head == "\r\n" {
            break;
        }
        if let Some(raw) = head.strip_prefix("content-length: ") {
            length = raw.trim().parse().unwrap();
        }
        auth |= head == "authorization: Bearer sample\r\n";
    }
    assert!(auth);
    let mut body = vec![0; length];
    reader.read_exact(&mut body).await.unwrap();
    identity::validate(&body)
}
