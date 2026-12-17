export const reporting = {
  'mod.rs': String.raw`mod entry;
mod guard;
mod validate;
pub use entry::{Sale, post};
use srijika_identity::User;
use srijika_storage::{Fault, Result, Transaction};

// Signed minor units across one department and currency, including refunds.
pub async fn total(
    tx: &mut dyn Transaction,
    user: &User,
    department: &str,
    currency: &str,
) -> Result<i64> {
    guard::owner(tx, user).await?;
    let sql = "SELECT CAST(COALESCE(SUM(amount),0) AS TEXT) AS total
        FROM srijika_data.sales WHERE department=$1 AND currency=$2";
    let args = [guard::text(department, 128)?, validate::currency(currency)?];
    tx.query(sql, &args)
        .await?
        .pop()
        .and_then(|row| row["total"].as_str()?.parse().ok())
        .ok_or(Fault::Database)
}
`,
  'entry.rs': String.raw`use super::{Result, Transaction, User, guard, validate};
use srijika_storage::Param;
pub struct Sale<'a> {
    pub ticket: &'a str,
    pub department: &'a str,
    pub currency: &'a str,
    pub category: &'a str,
    pub amount: i32,
    pub occurred: chrono::DateTime<chrono::Utc>,
}
pub async fn post(tx: &mut dyn Transaction, user: &User, item: Sale<'_>) -> Result<()> {
    guard::owner(tx, user).await?;
    let sql = "INSERT INTO srijika_data.sales (ticket,department,currency,category,amount,occurred)
        VALUES ($1,$2,$3,$4,$5,$6)";
    let args = [
        guard::text(item.ticket, 128)?,
        guard::text(item.department, 128)?,
        validate::currency(item.currency)?,
        validate::category(item.category)?,
        Param::Integer(item.amount),
        validate::occurred(item.occurred)?,
    ];
    tx.execute(sql, &args).await?;
    Ok(())
}
`,
  'validate.rs': String.raw`use super::{Fault, Result, guard};
use chrono::{DateTime, Datelike, SecondsFormat, Utc};
use srijika_storage::Param;

pub(super) fn currency(value: &str) -> Result<Param> {
    if value.len() != 3 || !value.bytes().all(|b| b.is_ascii_uppercase()) {
        return Err(Fault::Invalid);
    }
    Ok(Param::Text(value.into()))
}

pub(super) fn category(value: &str) -> Result<Param> {
    let valid = |c: char| c.is_alphanumeric() || matches!(c, ' ' | '-' | '_');
    if !value.chars().next().is_some_and(char::is_alphanumeric) || !value.chars().all(valid) {
        return Err(Fault::Invalid);
    }
    guard::text(value, 128)
}
pub(super) fn occurred(value: DateTime<Utc>) -> Result<Param> {
    if !(0..=9999).contains(&value.year()) || value.timestamp_subsec_nanos() >= 1_000_000_000 {
        return Err(Fault::Invalid);
    }
    Ok(Param::Text(
        value.to_rfc3339_opts(SecondsFormat::Millis, true),
    ))
}
`,
};
