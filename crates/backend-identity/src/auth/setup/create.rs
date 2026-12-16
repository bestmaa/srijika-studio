use crate::auth::account::{Account, decode, normalize};
use crate::{secret, text};
use serde_json::Value;
use srijika_operations::{Error, Result};
use srijika_storage::{Param::Text, Transaction};

pub(super) async fn owner(tx: &mut dyn Transaction, body: &Value) -> Result<Account> {
    let username = normalize(body)?;
    let verifier = secret::hash(text(body, "password", 256)?).await?;
    let sql = "INSERT INTO srijika_data.accounts(username,verifier,active,owner) \
        SELECT $1,$2,1,1 WHERE NOT EXISTS (SELECT 1 FROM srijika_data.accounts) \
        RETURNING id,username,owner=1 AS owner,active=1 AS active,verifier";
    let params = [Text(username), Text(verifier)];
    let row = tx
        .query(sql, &params)
        .await?
        .pop()
        .ok_or_else(|| Error::new(409, "Owner already configured."))?;
    decode(row)
}
