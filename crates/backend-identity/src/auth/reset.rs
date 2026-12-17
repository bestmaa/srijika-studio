use super::account;
mod flags;
mod keep;
use crate::{Outcome, User, record, text};
use serde_json::{Value, json};
use srijika_operations::{Error, Result};
use srijika_storage::Transaction;

pub(super) async fn run(
    tx: &mut dyn Transaction,
    body: &Value,
    actor: &User,
    key: &str,
) -> Result<Outcome> {
    let name = text(body, "username", 128)?;
    let mut target = account::find(tx, name)
        .await?
        .ok_or_else(|| Error::new(404, "Unknown account."))?;
    if key == "reset" {
        account::change(tx, body, &target.user.id).await?;
    } else {
        flags::update(tx, body, &mut target, key).await?;
    }
    record(tx, &actor.id, &format!("auth.{key}"), &target.user.id).await?;
    let mut data = json!(target.user);
    data["active"] = target.active.into();
    Ok(Outcome::data(data))
}
