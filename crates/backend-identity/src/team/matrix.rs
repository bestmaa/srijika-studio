use crate::{Outcome, User, auth, text};
use serde_json::Value;
use srijika_operations::{Error, Result};
use srijika_storage::Param::{Text, Uuid};
use srijika_storage::Transaction;

pub(super) async fn read(tx: &mut dyn Transaction, body: &Value, user: &User) -> Result<Outcome> {
    let mut account = user.id.clone();
    if body["username"].as_str().is_some_and(|s| !s.is_empty()) {
        auth::owner(Some(user))?;
        let name = text(body, "username", 128)?;
        let sql = "SELECT id FROM srijika_data.accounts WHERE username=$1";
        let rows = tx.query(sql, &[Text(name.into())]).await?;
        account = rows
            .first()
            .and_then(|r| r.get("id")?.as_str())
            .ok_or_else(|| Error::new(404, "Invalid request."))?
            .into();
    }
    let sql = "SELECT d.name AS department,r.name AS role,p.code AS permission \
        FROM srijika_data.memberships m JOIN srijika_data.departments d ON m.department=d.id \
        JOIN srijika_data.roles r ON m.role=r.id JOIN srijika_data.permissions p ON p.role=r.id \
        JOIN srijika_data.accounts a ON a.id=m.account \
        WHERE a.id=$1 AND a.active=1 ORDER BY d.name,r.name,p.code";
    let rows = tx.query(sql, &[Uuid(account)]).await?;
    Ok(Outcome::data(Value::from(rows)))
}
