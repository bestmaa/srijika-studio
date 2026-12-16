use crate::{Database, Fault, Result};

pub async fn verify_history<D: Database>(db: &D, expected: &[(String, String)]) -> Result<()> {
    let saved = db
        .transaction(|tx| {
            Box::pin(async move {
                tx.query(
                    "SELECT id, checksum FROM srijika_meta.migrations ORDER BY id",
                    &[],
                )
                .await
            })
        })
        .await?;
    let matches = saved.len() == expected.len()
        && saved.iter().zip(expected).all(|(row, (id, checksum))| {
            row.get("id").and_then(|v| v.as_str()) == Some(id.as_str())
                && row.get("checksum").and_then(|v| v.as_str()) == Some(checksum.as_str())
        });
    if matches { Ok(()) } else { Err(Fault::Drift) }
}
