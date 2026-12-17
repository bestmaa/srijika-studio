use super::account;
use crate::{Outcome, User, record, text};
use serde_json::{Value, json};
use srijika_operations::{Error, Result};
use srijika_storage::Transaction;

pub(super) async fn run(tx: &mut dyn Transaction, body: &Value, actor: &User) -> Result<Outcome> {
    if !actor.owner {
        return Err(Error::new(403, "Owner required."));
    }
    let name = text(body, "username", 128)?;
    let target = account::find(tx, name)
        .await?
        .ok_or_else(|| Error::new(404, "Unknown account."))?;
    account::change(tx, body, &target.user.id).await?;
    record(tx, &actor.id, "auth.reset", &target.user.id).await?;
    let mut data = json!(target.user);
    data["active"] = target.active.into();
    Ok(Outcome::data(data))
}
