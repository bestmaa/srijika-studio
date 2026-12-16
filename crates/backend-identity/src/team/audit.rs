use crate::{Outcome, User, text};
use serde_json::Value;
use srijika_operations::Result;
use srijika_storage::{Param, Transaction};

pub(super) async fn list(tx: &mut dyn Transaction, body: &Value, _owner: &User) -> Result<Outcome> {
    let mut params = Vec::new();
    for key in ["actor", "event", "subject", "correlation"] {
        params.push(if body.get(key).is_some() {
            Param::Text(text(body, key, 128)?.into())
        } else {
            Param::Null
        });
    }
    let sql = "SELECT actor,event,subject,created,correlation FROM srijika_data.activity \
               WHERE ($1::text IS NULL OR actor=$1) AND ($2::text IS NULL OR event=$2) \
               AND ($3::text IS NULL OR subject=$3) AND ($4::text IS NULL OR correlation=$4) \
               ORDER BY created DESC,id LIMIT 1000";
    Ok(Outcome::data(Value::from(tx.query(sql, &params).await?)))
}
