export const settings = {
  'mod.rs': String.raw`mod guard;
mod schema;
mod values;
use srijika_identity::User;
use srijika_storage::{Param, Result, Row, Transaction};

pub async fn read(tx: &mut dyn Transaction, user: &User) -> Result<Row> {
    guard::owner(tx, user).await?;
    values::all(tx).await
}

pub async fn save(tx: &mut dyn Transaction, user: &User, name: &str, value: &str) -> Result<Row> {
    guard::owner(tx, user).await?;
    schema::validate(name, value)?;
    let sql = "INSERT INTO srijika_data.settings (name,value) VALUES ($1,$2)
        ON CONFLICT(name) DO UPDATE SET value=excluded.value";
    tx.execute(sql, &[guard::text(name, 128)?, Param::Text(value.into())])
        .await?;
    values::all(tx).await
}
`,
  'values.rs': String.raw`use super::schema;
use srijika_storage::{Fault, Result, Row, Transaction};

pub(super) async fn all(tx: &mut dyn Transaction) -> Result<Row> {
    let mut result = Row::from_iter([
        ("name".into(), "My restaurant".into()),
        ("logo".into(), "".into()),
        ("theme".into(), "light".into()),
        ("font".into(), "system-ui".into()),
        ("palette".into(), "#154f43".into()),
        ("navigation".into(), "sidebar".into()),
    ]);
    let sql = "SELECT name,value FROM srijika_data.settings LIMIT 7";
    for row in tx.query(sql, &[]).await? {
        let key = row["name"].as_str().ok_or(Fault::Database)?;
        let value = row["value"].as_str().ok_or(Fault::Database)?;
        schema::validate(key, value)?;
        result.insert(key.into(), value.into());
    }
    Ok(result)
}
`,
  'schema.rs': String.raw`use srijika_storage::{Fault, Result};
mod logo;
pub(super) fn validate(key: &str, value: &str) -> Result<()> {
    let valid = match key {
        "name" => !value.trim().is_empty() && value.chars().count() <= 80,
        "palette" => {
            value.len() == 7
                && value.starts_with('#')
                && value[1..].bytes().all(|b| b.is_ascii_hexdigit())
        }
        "theme" => matches!(value, "light" | "dark" | "system"),
        "navigation" => matches!(value, "top" | "sidebar" | "compact"),
        "font" => matches!(value, "system-ui" | "serif" | "monospace"),
        "logo" => value.is_empty() || logo::valid(value),
        _ => false,
    };
    if !valid || value.chars().any(char::is_control) {
        return Err(Fault::Invalid);
    }
    Ok(())
}
`,
  'schema/logo.rs': String.raw`pub(super) fn valid(value: &str) -> bool {
    if value.len() > 1024 || value.contains('\\') || value.chars().any(char::is_whitespace) {
        return false;
    }
    if let Some(path) = value.strip_prefix('/') {
        return path
            .bytes()
            .next()
            .is_some_and(|b| b.is_ascii_alphanumeric());
    }
    let Some(url) = value.strip_prefix("https://") else {
        return false;
    };
    let host = url.split(['/', '?', '#']).next().unwrap_or_default();
    host.len() <= 253
        && host.split('.').all(|label| {
            !label.is_empty()
                && label.len() <= 63
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .bytes()
                    .all(|ch| ch.is_ascii_alphanumeric() || ch == b'-')
        })
}
`,
};
