use crate::auth::account::{Account, revoke};
use serde_json::Value;
use srijika_operations::{Error, Result};
use srijika_storage::Param::{Integer, Uuid};
use srijika_storage::Transaction;

pub(super) async fn update(
    tx: &mut dyn Transaction,
    body: &Value,
    target: &mut Account,
    key: &str,
) -> Result<()> {
    let flag = body[key]
        .as_bool()
        .ok_or_else(|| Error::new(400, "Invalid request."))?;
    let id = &target.user.id;
    super::keep::check(tx, target, flag).await?;
    match key {
        "owner" => target.user.owner = flag,
        "active" => target.active = flag,
        _ => return Err(Error::internal()),
    }
    let sql = "UPDATE srijika_data.accounts SET owner=$2,active=$3 WHERE id=$1";
    let owner = Integer(target.user.owner.into());
    let params = [Uuid(id.clone()), owner, Integer(target.active.into())];
    tx.execute(sql, &params).await?;
    revoke(tx, id).await
}
