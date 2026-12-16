use crate::auth::account;
use crate::{Outcome, User, record, secret, text};
use serde_json::{Value, json};
use srijika_operations::{Error, Result};
use srijika_storage::{Param::Text, Transaction};

pub(super) async fn staff(tx: &mut dyn Transaction, body: &Value, actor: &User) -> Result<Outcome> {
    let name = account::normalize(body)?;
    let taken = || Error::new(409, "Name already taken.");
    if account::find(tx, &name).await?.is_some() {
        return Err(taken());
    }
    let hash = secret::hash(text(body, "password", 256)?).await?;
    let sql = "INSERT INTO srijika_data.accounts(username,verifier,active,owner) VALUES($1,$2,1,0) \
               ON CONFLICT(username) DO NOTHING \
               RETURNING id,username,owner=1 AS owner,active=1 AS active,verifier";
    let params = [Text(name), Text(hash)];
    let row = tx.query(sql, &params).await?.pop().ok_or_else(taken)?;
    let member = account::decode(row)?.user;
    record(tx, &actor.id, "auth.create", &member.id).await?;
    Ok(Outcome::data(json!(member)))
}
