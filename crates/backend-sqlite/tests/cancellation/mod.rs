use super::{Database, Fault, Local, Settings, fixture};
use std::time::Duration;
const SQL: &str = "INSERT INTO srijika_data.orders(flag) VALUES(1)";
#[tokio::test]
async fn cancelled_work_releases_writer_with_rollback() {
    let project = fixture();
    let settings = Settings {
        timeout: Duration::from_millis(150),
        ..Settings::default()
    };
    let db = Local::open(project.path(), settings).unwrap();
    let delayed = db
        .transaction(|tx| {
            Box::pin(async move {
                tx.execute(SQL, &[]).await?;
                std::future::pending::<()>().await;
                Ok(())
            })
        })
        .await;
    assert_eq!(delayed, Err(Fault::Timeout));
    db.transaction(|tx| Box::pin(async move { tx.execute(SQL, &[]).await }))
        .await
        .unwrap();
}

mod aborted;
