use super::Readiness;
use srijika_storage::{Database, verify_history};

pub(super) async fn verify(health: &Readiness) -> bool {
    if let Some(rows) = &health.expected {
        return verify_history(&health.db, rows).await.is_ok();
    }
    health
        .db
        .transaction(|tx| {
            Box::pin(async move {
                let sql = "SELECT id,checksum FROM srijika_meta.migrations LIMIT 1";
                Ok(!tx.query(sql, &[]).await?.is_empty())
            })
        })
        .await
        .unwrap_or(false)
}
