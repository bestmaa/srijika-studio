use super::{quote, start};

#[tokio::test]
async fn nonzero_exit_invalidates_a_complete_reply() {
    let (_dir, client) = start(1500);
    assert_eq!(quote(&client, 10).await.unwrap_err().status, 502);
}

#[tokio::test]
async fn rejects_delayed_extra_output() {
    let (_dir, client) = start(1500);
    assert_eq!(quote(&client, 11).await.unwrap_err().status, 502);
}

#[tokio::test]
async fn deadline_includes_the_wait_for_worker_exit() {
    let (_dir, client) = start(500);
    assert_eq!(quote(&client, 12).await.unwrap_err().status, 504);
    assert_eq!(quote(&client, 8).await.unwrap()["cents"], 123);
}
