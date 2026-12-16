use srijika_storage::{Database, Fault, Postgres, Result, Row};

pub async fn rows(db: &Postgres) -> Result<Vec<Row>> {
    let sql = "SELECT * FROM srijika_data.orders ORDER BY id";
    db.transaction(|tx| Box::pin(async move { tx.query(sql, &[]).await }))
        .await
}

const PID: &str = "SELECT pg_backend_pid() AS pid";
pub async fn reuse(db: &Postgres) -> Result<()> {
    let other = db.clone();
    let before = db
        .transaction(|tx| {
            Box::pin(async move {
                assert_eq!(rows(&other).await, Err(Fault::Busy));
                tx.query(PID, &[]).await
            })
        })
        .await?;
    let after = db
        .transaction(|tx| Box::pin(async move { tx.query(PID, &[]).await }))
        .await?;
    assert_eq!(before.len(), 1);
    assert_eq!(before, after);
    Ok(())
}
