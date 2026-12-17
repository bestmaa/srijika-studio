export const inventory = {
  'mod.rs': String.raw`mod guard;
mod ledger;
mod movement;
use srijika_identity::User;
use srijika_storage::{Fault, Result, Transaction};

pub struct Movement<'a> {
    pub ticket: &'a str,
    pub sku: &'a str,
    pub location: &'a str,
    /// Signed quantities use the smallest unit for this SKU.
    pub delta: i32,
}

pub async fn balance(
    tx: &mut dyn Transaction,
    user: &User,
    sku: &str,
    location: &str,
) -> Result<i32> {
    guard::owner(tx, user).await?;
    ledger::balance(tx, sku, location).await
}
pub use movement::apply;
`,
  'ledger.rs': String.raw`use super::{Fault, Result, Transaction, guard};

pub(super) async fn balance(tx: &mut dyn Transaction, sku: &str, location: &str) -> Result<i32> {
    let args = [guard::text(sku, 128)?, guard::text(location, 128)?];
    let catalog = "SELECT i.sku FROM srijika_data.stock_items i
        CROSS JOIN srijika_data.stock_locations l WHERE i.sku=$1 AND l.name=$2";
    if tx.query(catalog, &args).await?.is_empty() {
        return Err(Fault::Missing);
    }
    let sql = "SELECT CAST(COALESCE(SUM(CASE WHEN location=$2 THEN amount ELSE -amount END),0)
        AS TEXT) AS balance FROM srijika_data.stock_moves
        WHERE sku=$1 AND (location=$2 OR other=$2)";
    tx.query(sql, &args)
        .await?
        .pop()
        .and_then(|row| row["balance"].as_str()?.parse().ok())
        .ok_or(Fault::Database)
}
`,
  'movement.rs': String.raw`use super::{Fault, Movement, Result, Transaction, User, guard, ledger};
mod insert;

pub async fn apply(tx: &mut dyn Transaction, user: &User, item: Movement<'_>) -> Result<String> {
    guard::owner(tx, user).await?;
    let quantity = item
        .delta
        .checked_abs()
        .filter(|&n| n > 0)
        .ok_or(Fault::Invalid)?;
    let kind = if item.delta > 0 { "receipt" } else { "consume" };
    let details =
        serde_json::to_string(&(kind, &user.id, item.sku, item.location, (), quantity, ()))
            .map_err(|_| Fault::Invalid)?;
    let previous = "SELECT id,details FROM srijika_data.stock_moves WHERE ticket=$1";
    let ticket = guard::text(item.ticket, 128)?;
    if let Some(row) = tx.query(previous, &[ticket]).await?.pop() {
        if row["details"] != details {
            return Err(Fault::Unique);
        }
        return row["id"].as_str().map(String::from).ok_or(Fault::Database);
    }
    let current = ledger::balance(tx, item.sku, item.location).await?;
    if current.checked_add(item.delta).is_none_or(|n| n < 0) {
        return Err(Fault::Check);
    }
    insert::write(tx, user, item, kind, details).await
}
`,
  'movement/insert.rs': String.raw`use super::{Movement, Result, Transaction, User};
use srijika_storage::Param::{Integer, Text, Uuid};
pub(super) async fn write(
    tx: &mut dyn Transaction,
    user: &User,
    item: Movement<'_>,
    kind: &str,
    details: String,
) -> Result<String> {
    let id = uuid::Uuid::new_v4().to_string();
    let now = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let sql = "INSERT INTO srijika_data.stock_moves
        (id,ticket,actor,sku,kind,location,amount,details,created)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)";
    let args = [
        Uuid(id.clone()),
        Text(item.ticket.into()),
        Text(user.id.clone()),
        Text(item.sku.into()),
        Text(kind.into()),
        Text(item.location.into()),
        Integer(item.delta),
        Text(details),
        Text(now),
    ];
    tx.execute(sql, &args).await?;
    Ok(id)
}
`,
};
