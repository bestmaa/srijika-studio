export const notifications = {
  'mod.rs': String.raw`mod guard;
mod queue;
mod recipient;
mod worker;
pub use queue::enqueue;
use srijika_identity::User;
use srijika_storage::{Fault, Param, Result, Transaction};
use uuid::Uuid;
pub use worker::deliver;

/// Use bounded calls and deduplicate on the notification ID across retries.
pub trait Delivery: Send + Sync {
    fn send(&self, recipient: &str, message: &str, id: &str) -> Result<()>;
}
`,
  'recipient.rs': String.raw`use super::{Param, Result, Transaction};

pub(super) async fn allowed(tx: &mut dyn Transaction, recipient: &str) -> Result<bool> {
    let sql = "SELECT a.id FROM srijika_data.accounts a
        LEFT JOIN srijika_data.subscriptions s ON s.account=a.id
        WHERE a.id=$1 AND a.active=1 AND COALESCE(s.enabled,1)=1";
    let rows = tx.query(sql, &[Param::Uuid(recipient.into())]).await?;
    Ok(!rows.is_empty())
}
`,
  'queue.rs': String.raw`use super::{Fault, Param, Result, Transaction, User, Uuid, guard, recipient};
mod insert;
pub async fn enqueue(
    tx: &mut dyn Transaction,
    user: &User,
    recipient: Uuid,
    event: &str,
    message: &str,
) -> Result<Option<Uuid>> {
    guard::owner(tx, user).await?;
    guard::text(event, 128)?;
    let content = guard::text(message, 512)?;
    let recipient = recipient.to_string();
    let dedup = serde_json::to_string(&(&recipient, event)).map_err(|_| Fault::Invalid)?;
    let arg = Param::Text(dedup);
    let sql = "SELECT id,message FROM srijika_data.notifications WHERE dedup=$1";
    if let Some(row) = tx.query(sql, std::slice::from_ref(&arg)).await?.pop() {
        if row["message"] != message {
            return Err(Fault::Unique);
        }
        return insert::existing(&row).map(Some);
    }
    if !recipient::allowed(tx, &recipient).await? {
        return Ok(None);
    }
    insert::notice(tx, recipient, arg, content).await.map(Some)
}
`,
  'queue/insert.rs': String.raw`use super::{Param, Result, Transaction, Uuid};

pub(super) fn existing(row: &srijika_storage::Row) -> Result<Uuid> {
    let id = row["id"].as_str().ok_or(srijika_storage::Fault::Database)?;
    id.parse().map_err(|_| srijika_storage::Fault::Database)
}

pub(super) async fn notice(
    tx: &mut dyn Transaction,
    recipient: String,
    dedup: Param,
    message: Param,
) -> Result<Uuid> {
    let id = Uuid::new_v4();
    let created = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let sql = "INSERT INTO srijika_data.notifications
        (id,dedup,recipient,message,created,seen,delivery,attempts)
        VALUES ($1,$2,$3,$4,$5,0,'queued',0)";
    let args = [
        Param::Uuid(id.to_string()),
        dedup,
        Param::Uuid(recipient),
        message,
        Param::Text(created),
    ];
    tx.execute(sql, &args).await?;
    Ok(id)
}
`,
  'worker.rs': String.raw`use super::{Delivery, Result, User, Uuid, guard};
use srijika_storage::Database;
use std::sync::Arc;
mod attempt;

fn attempts(job: &srijika_storage::Row) -> Result<i32> {
    let value = job["attempts"].as_i64().filter(|v| (0..3).contains(v));
    Ok(value.ok_or(super::Fault::Database)? as i32)
}

// Run from a worker after the enqueue transaction has committed.
pub async fn deliver(
    db: &impl Database,
    user: &User,
    id: Uuid,
    provider: Arc<impl Delivery + 'static>,
) -> Result<&'static str> {
    let actor = user.clone();
    db.transaction(move |tx| {
        Box::pin(async move {
            guard::owner(tx, &actor).await?;
            attempt::run(tx, id.to_string(), provider.as_ref()).await
        })
    })
    .await
}
`,
  'worker/attempt.rs': String.raw`use super::super::{Delivery, Fault, Param, Result, Transaction, recipient};

pub(super) async fn run(
    tx: &mut dyn Transaction,
    id: String,
    sender: &impl Delivery,
) -> Result<&'static str> {
    let arg = Param::Uuid(id.clone());
    let sql = "SELECT message,recipient,attempts FROM srijika_data.notifications
        WHERE id=$1 AND delivery='queued' FOR UPDATE";
    let Some(job) = tx.query(sql, std::slice::from_ref(&arg)).await?.pop() else {
        return Ok("idle");
    };
    let to = job["recipient"].as_str().ok_or(Fault::Database)?;
    let text = job["message"].as_str().ok_or(Fault::Database)?;
    let mut n = super::attempts(&job)?;
    let state = if !recipient::allowed(tx, to).await? {
        "skipped"
    } else if sender.send(to, text, &id).is_ok() {
        "sent"
    } else {
        n += 1;
        if n == 3 { "failed" } else { "queued" }
    };
    let save = "UPDATE srijika_data.notifications SET delivery=$1,attempts=$2 WHERE id=$3";
    tx.execute(save, &[Param::Text(state.into()), Param::Integer(n), arg])
        .await?;
    Ok(state)
}
`,
};
