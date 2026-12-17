use super::{Database, Fault, fixture, open};
const SQL: &str = "INSERT INTO srijika_data.orders(flag) VALUES(1)";
#[tokio::test]
async fn even_ignored_sql_failures_prevent_commit() {
    let project = fixture();
    let db = open(&project);
    let result = db
        .transaction(|tx| {
            Box::pin(async move {
                tx.execute(SQL, &[]).await?;
                let _ = tx.execute(SQL, &[]).await;
                Ok(())
            })
        })
        .await;
    assert_eq!(result, Err(Fault::Unique));
    db.transaction(|tx| Box::pin(async move { tx.execute(SQL, &[]).await }))
        .await
        .unwrap();
}
