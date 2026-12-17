use srijika_storage::{Database, Fault, Postgres, Result, Transaction};

async fn pause(tx: &mut dyn Transaction) -> Result<()> {
    tx.execute("UPDATE srijika_data.orders SET amount=777", &[])
        .await?;
    // Leave a margin between the transaction deadline and the server statement timeout.
    tokio::time::sleep(std::time::Duration::from_millis(150)).await;
    tx.query("SELECT 1 AS n FROM pg_sleep(25)", &[]).await?;
    Ok(())
}

pub async fn expire(db: &Postgres) -> Result<()> {
    let result = db.transaction(|tx| Box::pin(pause(tx))).await;
    assert_eq!(result, Err(Fault::Timeout));
    Ok(())
}

pub async fn abort(db: &Postgres, lines: &mut impl Iterator<Item = String>) -> Result<()> {
    let worker = db.clone();
    let task = tokio::spawn(async move { worker.transaction(|tx| Box::pin(pause(tx))).await });
    // The observer waits for pg_sleep before telling this client to drop its future.
    assert_eq!(lines.next().as_deref(), Some("cancel"));
    task.abort();
    assert!(task.await.unwrap_err().is_cancelled());
    Ok(())
}
