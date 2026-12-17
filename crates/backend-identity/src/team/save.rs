use crate::{Outcome, User, record, text};
use serde_json::{Value, json};
use srijika_operations::Result;
use srijika_storage::Param::{Json, Uuid};
use srijika_storage::Transaction;
mod grants;
mod names;
pub(super) use names::department;

pub(super) async fn role(
    tx: &mut dyn Transaction,
    body: &Value,
    actor: &User,
    routes: &[String],
) -> Result<Outcome> {
    let name = text(body, "name", 128)?;
    let grants = grants::validate(&body["permissions"], routes)?;
    let id = names::id(tx, names::ROLE, name).await?;
    let sql = "DELETE FROM srijika_data.permissions WHERE role=$1";
    tx.execute(sql, &[Uuid(id.clone())]).await?;
    let sql = "INSERT INTO srijika_data.permissions(role,code) \
               SELECT $1,value FROM jsonb_array_elements_text($2::jsonb)";
    tx.execute(sql, &[Uuid(id.clone()), Json(json!(grants))])
        .await?;
    record(tx, &actor.id, "roles.role", &id).await?;
    Ok(Outcome::data(json!({"id":id,"name":name})))
}
