use super::{quote, request, serve};
use tokio::io::AsyncReadExt;
use tokio::time::{Duration, timeout};
#[tokio::test]
async fn closes_stalled_http_on_timeout_or_shutdown() {
    for shutdown in [false, true] {
        let (c, listener) = serve(if shutdown { 12000 } else { 500 }).await;
        let hold = async {
            let (mut stream, _) = listener.accept().await.unwrap();
            request::read(&mut stream).await;
            assert_eq!(quote(&c, 1).await.unwrap_err().status, 503);
            if shutdown {
                c.close().await;
            }
            let n = stream.read(&mut [0; 1]).await.unwrap();
            assert_eq!(n, 0);
        };
        let test = async { tokio::join!(quote(&c, 23), hold) };
        let (result, ()) = timeout(Duration::from_secs(4), test).await.unwrap();
        assert_eq!(result.unwrap_err().status, 504);
    }
}
