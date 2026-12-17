use super::{Request, Result, Value, session};
use srijika_storage::{Param, Transaction};
pub(super) fn lookup(req: &Request) -> Request {
    Request {
        method: "GET".into(),
        path: String::new(),
        headers: [("cookie".into(), req.headers["cookie"].clone())].into(),
        body: Value::Null,
    }
}
pub(super) async fn resolve(tx: &mut dyn Transaction, req: &Request) -> Result<Option<Value>> {
    let Some(user) = session::current(tx, req).await? else {
        return Ok(None);
    };
    let mut actor = serde_json::json!(user);
    if !user.owner {
        let sql = "SELECT DISTINCT p.code FROM srijika_data.memberships m
 JOIN srijika_data.departments d ON d.id=m.department AND d.name='global'
 JOIN srijika_data.roles r ON r.id=m.role JOIN srijika_data.permissions p ON p.role=r.id
 JOIN srijika_data.accounts a ON a.id=m.account WHERE a.id=$1 AND a.active=1 ORDER BY p.code";
        let rows = tx.query(sql, &[Param::Uuid(user.id)]).await?;
        actor["grants"] = Value::Array(rows.into_iter().map(|row| row["code"].clone()).collect());
    }
    Ok(Some(actor))
}
