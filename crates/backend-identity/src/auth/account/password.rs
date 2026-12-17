use crate::{secret, text};
use serde_json::Value;
use srijika_operations::Result;
use srijika_storage::Param::{Text, Uuid};
use srijika_storage::Transaction;

pub(crate) async fn change(tx: &mut dyn Transaction, body: &Value, id: &str) -> Result<String> {
    let verifier = secret::hash(text(body, "password", 256)?).await?;
    let sql = "UPDATE srijika_data.accounts SET verifier=$2 WHERE id=$1";
    tx.execute(sql, &[Uuid(id.into()), Text(verifier.clone())])
        .await?;
    revoke(tx, id).await?;
    Ok(verifier)
}

pub(crate) async fn revoke(tx: &mut dyn Transaction, id: &str) -> Result<()> {
    let sql = "DELETE FROM srijika_data.sessions WHERE account=$1";
    tx.execute(sql, &[Uuid(id.into())]).await?;
    Ok(())
}
