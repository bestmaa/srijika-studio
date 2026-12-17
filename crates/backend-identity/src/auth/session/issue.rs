use super::cookie::cookie;
use crate::{Outcome, User, record, secret};
use chrono::Utc;
use serde_json::json;
use srijika_operations::{Request, Result};
use srijika_storage::Param::{Text, Uuid};
use srijika_storage::Transaction;
const AGE: i64 = 8 * 3600;

pub(crate) async fn login(
    tx: &mut dyn Transaction,
    request: &Request,
    user: &User,
    local_http: bool,
) -> Result<Outcome> {
    super::remove(tx, request).await?;
    let value = secret::random(32)?;
    let expires = (Utc::now().timestamp_millis() + AGE * 1000).to_string();
    let sql = "INSERT INTO srijika_data.sessions(account,digest,expires) VALUES($1,$2,$3)";
    let digest = secret::digest(&value);
    let params = [Uuid(user.id.clone()), Text(digest), Text(expires)];
    tx.execute(sql, &params).await?;
    record(tx, &user.id, "auth.sign-in", &user.id).await?;
    let mut outcome = Outcome::data(json!(user));
    outcome.cookie = Some(cookie(&value, AGE, local_http));
    Ok(outcome)
}
