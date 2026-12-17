use super::account;
use crate::{Outcome, record, text};
use serde_json::{Value, json};
use srijika_operations::{Error, Result};
use srijika_storage::Transaction;
mod key;
pub(super) use key::issue;

pub(super) async fn recover(
    tx: &mut dyn Transaction,
    body: &Value,
    actor: &str,
) -> Result<Outcome> {
    let recovery = text(body, "recovery", 128)?;
    let name = account::normalize(body)?;
    let denied = || Error::new(403, "Invalid recovery details.");
    let owner = account::find(tx, &name)
        .await?
        .filter(|a| a.active && a.user.owner)
        .ok_or_else(denied)?;
    let id = &owner.user.id;
    if !key::matches(tx, id, recovery, &owner.verifier).await? {
        return Err(denied());
    }
    let verifier = account::change(tx, body, id).await?;
    let replacement = issue(tx, id, &verifier).await?;
    record(tx, actor, "auth.recover", id).await?;
    Ok(Outcome::data(json!({"recovery": replacement})))
}
