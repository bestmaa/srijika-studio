use crate::{team::input::invalid, text};
use serde_json::Value;
use srijika_operations::{Error, Result};
use srijika_storage::{Param::Text, Transaction};

pub(super) async fn lookup(tx: &mut dyn Transaction, body: &Value) -> Result<(String, String)> {
    let user = text(body, "username", 128)?;
    let department = text(body, "department", 128)?;
    let sql = "SELECT a.id AS account,d.id AS department \
               FROM srijika_data.accounts a CROSS JOIN srijika_data.departments d \
               WHERE a.username=$1 AND a.active=1 AND d.name=$2";
    let params = [Text(user.into()), Text(department.into())];
    let row = tx.query(sql, &params).await?.pop().ok_or_else(invalid)?;
    let id = |key: &str| {
        row.get(key)
            .and_then(Value::as_str)
            .map(str::to_owned)
            .ok_or_else(Error::internal)
    };
    Ok((id("account")?, id("department")?))
}
