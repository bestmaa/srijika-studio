use srijika_storage::{Fault, Postgres, Result, Settings, Transaction, verify_history};
use std::time::Duration;

pub fn open() -> Result<Postgres> {
    Postgres::from_env(Settings {
        max_size: 1,
        wait: Duration::from_millis(500),
        timeout: Duration::from_secs(4),
    })
}

pub async fn history(db: &Postgres) -> Result<()> {
    let checksum = std::env::args().nth(1).expect("Expected checksum");
    let mut history = [("000001".to_owned(), checksum)];
    verify_history(db, &history).await?;
    assert_eq!(verify_history(db, &[]).await, Err(Fault::Drift));
    history[0].1.push('x');
    assert_eq!(verify_history(db, &history).await, Err(Fault::Drift));
    Ok(())
}

pub async fn swallowed(tx: &mut dyn Transaction, fault: Fault) -> Result<()> {
    tx.execute("UPDATE srijika_data.orders SET amount=123", &[])
        .await?;
    if fault == Fault::Database {
        let _ = tx.query("SELECT 1 AS x, 2 AS x", &[]).await;
    } else {
        let _ = tx.execute("COMMIT", &[]).await;
    }
    Ok(())
}
