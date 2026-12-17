use crate::{Entry, Provider, Unavailable};
use rusqlite::Connection;
use std::sync::{Mutex, MutexGuard};
mod lookup;
mod store;

/// An isolated, in-memory SQLite binding with no persistent files.
pub struct Sqlite(Mutex<Connection>);
impl Sqlite {
    pub fn open() -> Result<Self, Unavailable> {
        let db = Connection::open_in_memory()?;
        db.execute_batch(
            "CREATE TABLE cache (
            key TEXT PRIMARY KEY, tag TEXT NOT NULL,
            expires INTEGER NOT NULL, body BLOB NOT NULL
        ); CREATE INDEX affected ON cache(tag)",
        )?;
        Ok(Self(Mutex::new(db)))
    }
    fn lock(&self) -> Result<MutexGuard<'_, Connection>, Unavailable> {
        self.0.lock().map_err(|_| Unavailable)
    }
}
impl From<rusqlite::Error> for Unavailable {
    fn from(_: rusqlite::Error) -> Self {
        Self
    }
}
