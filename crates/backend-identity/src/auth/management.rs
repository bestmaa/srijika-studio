use super::{owner, reset, strict};
use crate::{Outcome, User};
use serde_json::Value;
use srijika_operations::{Error, Request, Result};
use srijika_storage::Transaction;
mod create;

pub(super) async fn run(
    tx: &mut dyn Transaction,
    request: &Request,
    user: Option<&User>,
    action: &str,
) -> Result<Outcome> {
    let body = &request.body;
    match (request.method.as_str(), action) {
        ("POST", "create") => create::staff(tx, body, strict(user)?).await,
        ("GET", "list") => {
            owner(user)?;
            let sql = "SELECT id,username,owner=1 AS owner,active=1 AS active \
                       FROM srijika_data.accounts ORDER BY username";
            Ok(Outcome::data(Value::from(tx.query(sql, &[]).await?)))
        }
        ("POST", "active" | "owner" | "reset") => reset::run(tx, body, owner(user)?, action).await,
        _ => Err(Error::new(404, "Unknown route.")),
    }
}
