use super::input::distinct;
use crate::{Outcome, User, record};
use serde_json::{Value, json};
use srijika_operations::{Error, Result};
use srijika_storage::Param::{Json, Uuid};
use srijika_storage::Transaction;
mod target;

pub(super) async fn apply(tx: &mut dyn Transaction, body: &Value, actor: &User) -> Result<Outcome> {
    let (account, department) = target::lookup(tx, body).await?;
    let roles = distinct(&body["roles"], 40)?;
    let sql = "DELETE FROM srijika_data.memberships WHERE account=$1 AND department=$2";
    tx.execute(sql, &[Uuid(account.clone()), Uuid(department.clone())])
        .await?;
    let sql = "INSERT INTO srijika_data.memberships(account,department,role) \
               SELECT $1,$2,id FROM srijika_data.roles \
               WHERE name IN (SELECT value FROM jsonb_array_elements_text($3::jsonb))";
    let params = [Uuid(account.clone()), Uuid(department), Json(json!(roles))];
    if tx.execute(sql, &params).await? != roles.len() as u64 {
        return Err(Error::new(400, "Unknown role."));
    }
    record(tx, &actor.id, "roles.assign", &account).await?;
    Ok(Outcome::data(json!({"roles":roles})))
}
