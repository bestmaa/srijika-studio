use super::{quote, start};
use tokio::time::{Duration, timeout};
mod process;
mod wait;

#[tokio::test]
async fn cancelled_and_closed_calls_reap_workers() {
    for drop_future in [true, false] {
        let (root, client) = start(15000);
        let other = client.clone();
        let task = tokio::spawn(async move { quote(&other, 0).await });
        let ready = root.path().join("ready");
        wait::ready(&ready).await;
        assert_eq!(quote(&client, 8).await.unwrap_err().status, 503);
        let deadline = Duration::from_secs(3);
        if drop_future {
            task.abort();
            assert!(task.await.is_err());
            wait::until(|| process::stopped(&ready)).await;
        } else {
            timeout(deadline, client.close()).await.unwrap();
            assert_eq!(task.await.unwrap().unwrap_err().status, 504);
        }
        assert!(process::stopped(&ready));
        client.close().await;
    }
}
