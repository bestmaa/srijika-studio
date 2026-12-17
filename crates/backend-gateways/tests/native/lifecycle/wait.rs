use std::path::Path;
use tokio::time::{Duration, sleep, timeout};
pub(super) async fn until(check: impl Fn() -> bool) {
    timeout(Duration::from_secs(3), async {
        while !check() {
            sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .unwrap();
}

pub(super) async fn ready(file: &Path) {
    until(|| file.exists()).await;
}
