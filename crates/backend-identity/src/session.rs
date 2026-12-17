use crate::{User, secret};
use srijika_operations::{Error, Request, Result};
use srijika_storage::{Param, Transaction};
mod cookie;
pub(crate) use cookie::token;
pub(crate) async fn current(tx: &mut dyn Transaction, request: &Request) -> Result<Option<User>> {
    let Some(raw) = token(request) else {
        return Ok(None);
    };
    let sql = "SELECT a.id,a.username,a.owner=1 AS owner,s.expires FROM srijika_data.sessions s
 JOIN srijika_data.accounts a ON a.id=s.account WHERE s.digest=$1 AND a.active=1";
    let mut rows = tx.query(sql, &[Param::Text(secret::digest(raw))]).await?;
    let Some(row) = rows.pop() else {
        return Ok(None);
    };
    let expiry = row
        .get("expires")
        .and_then(|v| v.as_str()?.parse::<i64>().ok());
    if expiry.is_none_or(|end| end <= chrono::Utc::now().timestamp_millis()) {
        return Ok(None);
    }
    serde_json::from_value(serde_json::Value::Object(row))
        .map(Some)
        .map_err(|_| Error::internal())
}
