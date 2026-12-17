use super::{quote, start};
use serde_json::json;
#[tokio::test]
async fn refuses_bad_frames_and_guards_the_operation() {
    let (_dir, client) = start(1500);
    let read = client.for_operation("orders.read");
    let denied = read.call("shipping", json!({"grams":0})).await.unwrap_err();
    assert_eq!(denied.status, 403);
    let quote_op = client.for_operation("orders.quote");
    let err = quote_op.call("unknown", json!({})).await.unwrap_err();
    assert_eq!(err.status, 403);
    for value in 1..=7 {
        let err = quote(&client, value).await.unwrap_err();
        assert_eq!(err.status, 502);
        assert_eq!(err.to_string(), "Gateway call failed.");
    }
    assert_eq!(quote(&client, 8).await.unwrap(), json!({"cents":123}));
    client.close().await;
    assert_eq!(quote(&client, 8).await.unwrap_err().status, 503);
}

#[tokio::test]
async fn deadline_releases_the_slot() {
    let (_dir, client) = start(400);
    assert_eq!(quote(&client, 0).await.unwrap_err().status, 504);
    assert_eq!(quote(&client, 9).await.unwrap()["cents"], 123);
}
