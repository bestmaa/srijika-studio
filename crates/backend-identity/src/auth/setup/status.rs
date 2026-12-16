use crate::{Installation, Outcome};
use serde_json::json;
use srijika_operations::Result;
use srijika_storage::Transaction;

pub(super) async fn empty(tx: &mut dyn Transaction) -> Result<bool> {
    let sql = "SELECT id FROM srijika_data.accounts LIMIT 1";
    Ok(tx.query(sql, &[]).await?.is_empty())
}

pub(crate) async fn inspect(
    tx: &mut dyn Transaction,
    installation: &Installation,
) -> Result<Outcome> {
    let setup = empty(tx).await?;
    if setup {
        installation.ensure()?;
    }
    Ok(Outcome::data(json!({"setup":setup})))
}
