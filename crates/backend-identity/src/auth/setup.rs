use super::recovery;
use crate::{Installation, Outcome, record, text};
use serde_json::{Value, json};
use srijika_operations::{Error, Result};
use srijika_storage::Transaction;
mod create;
mod status;
pub(super) use status::inspect;

pub(super) async fn bootstrap(
    tx: &mut dyn Transaction,
    installation: &Installation,
    body: &Value,
    actor: &str,
) -> Result<Outcome> {
    if !status::empty(tx).await? {
        return Err(Error::new(409, "Owner already configured."));
    }
    installation.verify(text(body, "setup", 512)?)?;
    let account = create::owner(tx, body).await?;
    let sql =
        "INSERT INTO srijika_data.departments(name) VALUES('global') ON CONFLICT(name) DO NOTHING";
    tx.execute(sql, &[]).await?;
    let id = &account.user.id;
    let mut data = json!(account.user);
    data["recovery"] = recovery::issue(tx, id, &account.verifier).await?.into();
    record(tx, actor, "auth.bootstrap", id).await?;
    Ok(Outcome::data(data))
}
