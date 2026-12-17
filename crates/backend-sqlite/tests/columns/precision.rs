use super::{Database, Param, fixture, open};
use crate::Fault;
#[tokio::test]
async fn refuses_silent_loss_of_timestamp_precision() {
    let project = fixture();
    let db = open(&project);
    let stamp = Param::Timestamp("2026-01-01T00:00:00.1234567Z".into());
    let result = db
        .transaction(|tx| {
            Box::pin(async move {
                let sql = "INSERT INTO srijika_data.orders(time) VALUES($1)";
                tx.execute(sql, &[stamp]).await
            })
        })
        .await;
    assert_eq!(result, Err(Fault::Invalid));
}
