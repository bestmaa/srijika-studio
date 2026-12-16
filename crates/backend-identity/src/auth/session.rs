use crate::{Outcome, User, record, secret, token};
use serde_json::Value;
use srijika_operations::{Request, Result};
use srijika_storage::{Param::Text, Transaction};
mod cookie;
mod issue;
pub(super) use issue::login;

async fn remove(tx: &mut dyn Transaction, request: &Request) -> Result<()> {
    if let Some(old) = token(request) {
        let sql = "DELETE FROM srijika_data.sessions WHERE digest=$1";
        tx.execute(sql, &[Text(secret::digest(old))]).await?;
    }
    Ok(())
}

pub(super) async fn logout(
    tx: &mut dyn Transaction,
    request: &Request,
    user: &User,
    local_http: bool,
) -> Result<Outcome> {
    remove(tx, request).await?;
    record(tx, &user.id, "auth.sign-out", &user.id).await?;
    let mut outcome = Outcome::data(Value::Null);
    outcome.cookie = Some(cookie::cookie("", 0, local_http));
    Ok(outcome)
}
