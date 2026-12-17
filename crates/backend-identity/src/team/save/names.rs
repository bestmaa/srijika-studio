use crate::{Outcome, User, record, text};
use serde_json::{Value, json};
use srijika_operations::{Error, Result};
use srijika_storage::{Param::Text, Transaction};

pub(super) async fn id(tx: &mut dyn Transaction, sql: &str, name: &str) -> Result<String> {
    let mut rows = tx.query(sql, &[Text(name.into())]).await?;
    let row = rows
        .pop()
        .ok_or_else(|| Error::new(409, "Invalid request."))?;
    row.get("id")
        .and_then(Value::as_str)
        .map(str::to_owned)
        .ok_or_else(Error::internal)
}

pub(super) const ROLE: &str = "INSERT INTO srijika_data.roles(name) VALUES($1) \
              ON CONFLICT(name) DO UPDATE SET name=EXCLUDED.name RETURNING id";

pub(crate) async fn department(
    tx: &mut dyn Transaction,
    body: &Value,
    actor: &User,
) -> Result<Outcome> {
    let name = text(body, "name", 128)?;
    let sql = "INSERT INTO srijika_data.departments(name) VALUES($1) ON CONFLICT(name) DO NOTHING RETURNING id";
    let id = id(tx, sql, name).await?;
    record(tx, &actor.id, "roles.department", &id).await?;
    Ok(Outcome::data(json!({"id":id,"name":name})))
}
