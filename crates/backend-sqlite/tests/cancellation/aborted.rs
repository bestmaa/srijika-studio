use super::{Database, SQL, fixture};
use crate::open;
#[tokio::test]
async fn dropping_transaction_before_return_discards_changes() {
    let project = fixture();
    let db = open(&project);
    let replica = db.clone();
    let (ready, rx) = tokio::sync::oneshot::channel();
    let task = tokio::spawn(async move {
        replica
            .transaction(|tx| {
                Box::pin(async move {
                    tx.execute(SQL, &[]).await?;
                    ready.send(()).unwrap();
                    std::future::pending::<()>().await;
                    Ok(())
                })
            })
            .await
    });
    rx.await.unwrap();
    task.abort();
    assert!(task.await.unwrap_err().is_cancelled());
    db.transaction(|tx| Box::pin(async move { tx.execute(SQL, &[]).await }))
        .await
        .unwrap();
}
