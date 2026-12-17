export const files = {
  'mod.rs': String.raw`mod guard;
mod pending;
mod validate;
mod write;
pub use pending::Pending;
use srijika_identity::User;
use srijika_storage::{Fault, Param, Result, Row, Transaction};
pub use write::store;

/// Use bounded calls. Creation must be private and exclusive. Deletion must be idempotent.
pub trait Storage: Sync {
    fn create(&self, key: &str, bytes: &[u8]) -> Result<()>;
    fn delete(&self, key: &str) -> Result<()>;
}

pub async fn metadata(tx: &mut dyn Transaction, user: &User, id: uuid::Uuid) -> Result<Row> {
    guard::owner(tx, user).await?;
    let sql = "SELECT id,mime,size,published FROM srijika_data.uploads WHERE id=$1";
    tx.query(sql, &[Param::Uuid(id.to_string())])
        .await?
        .pop()
        .ok_or(Fault::Missing)
}
`,
  'pending.rs': String.raw`use super::{Fault, Result, Storage};
use std::sync::{Arc, OnceLock};

/// Keep one clone outside the transaction for cleanup on a confirmed rollback.
#[derive(Clone, Default)]
pub struct Pending(Arc<OnceLock<String>>);

impl Pending {
    pub(super) fn create(&self, store: &impl Storage, bytes: &[u8]) -> Result<&str> {
        if self.0.get().is_some() {
            return Err(Fault::Invalid);
        }
        let key = uuid::Uuid::new_v4().to_string();
        store.create(&key, bytes)?;
        if let Err(extra) = self.0.set(key) {
            store.delete(&extra)?;
            return Err(Fault::Invalid);
        }
        self.0.get().map(String::as_str).ok_or(Fault::Unavailable)
    }

    pub fn discard(&self, store: &impl Storage) -> Result<()> {
        if let Some(key) = self.0.get() {
            store.delete(key)?;
        }
        Ok(())
    }
}
`,
  'validate.rs': String.raw`use super::{Fault, Result};
pub(super) fn content(mime: &str, bytes: &[u8]) -> Result<()> {
    if !(1..=524_288).contains(&bytes.len()) {
        return Err(Fault::Invalid);
    }
    let valid = match mime {
        "image/png" => bytes.len() > 32 && bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
        "text/plain" => !bytes.contains(&0) && std::str::from_utf8(bytes).is_ok(),
        _ => false,
    };
    if !valid {
        return Err(Fault::Invalid);
    }
    Ok(())
}
`,
  'write.rs': String.raw`use super::{Param, Pending, Result, Storage, Transaction, User, guard, validate};
use uuid::Uuid;

pub async fn store(
    tx: &mut dyn Transaction,
    user: &User,
    storage: &impl Storage,
    pending: &Pending,
    mime: &str,
    bytes: &[u8],
) -> Result<Uuid> {
    guard::owner(tx, user).await?;
    validate::content(mime, bytes)?;
    let id = Uuid::new_v4();
    let key = pending.create(storage, bytes)?;
    let sql = "INSERT INTO srijika_data.uploads (id,object_key,mime,size,published)
        VALUES ($1,$2,$3,$4,0)";
    let args = [
        Param::Uuid(id.to_string()),
        Param::Text(key.into()),
        guard::text(mime, 128)?,
        Param::Integer(bytes.len() as i32),
    ];
    if let Err(error) = tx.execute(sql, &args).await {
        pending.discard(storage)?;
        return Err(error);
    }
    Ok(id)
}
`,
};
