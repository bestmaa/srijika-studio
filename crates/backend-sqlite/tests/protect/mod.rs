use super::{Database, Fault, fixture, open};
#[tokio::test]
async fn cannot_change_history_or_transaction_boundaries() {
    let project = fixture();
    let db = open(&project);
    for (sql, fault) in [
        ("DELETE FROM srijika_meta.migrations", Fault::Denied),
        ("SELECT 1; COMMIT", Fault::Invalid),
        ("ROLLBACK", Fault::Invalid),
        ("SELECT 1 AS a,2 AS a", Fault::Database),
    ] {
        let query = db
            .transaction(move |tx| Box::pin(async move { tx.query(sql, &[]).await }))
            .await;
        assert_eq!(query, Err(fault));
    }
}
