use super::{Entry, Provider, Sqlite, Unavailable};
use rusqlite::OptionalExtension;

fn decode(row: &rusqlite::Row<'_>) -> rusqlite::Result<Entry> {
    Ok(Entry {
        key: row.get(0)?,
        tag: row.get(1)?,
        expires_ms: row.get::<_, i64>(2)?.max(0) as u64,
        body: row.get(3)?,
    })
}
impl Provider for Sqlite {
    fn read(&self, key: &str, now: u64) -> Result<Option<Entry>, Unavailable> {
        let db = self.lock()?;
        let now = i64::try_from(now).map_err(|_| Unavailable)?;
        db.execute("DELETE FROM cache WHERE expires<=?1", [now])?;
        let sql = "SELECT key,tag,expires,body FROM cache WHERE key=?1";
        Ok(db.query_row(sql, [key], decode).optional()?)
    }
    fn write(&self, entry: Entry) -> Result<(), Unavailable> {
        self.insert(entry)
    }
    fn invalidate(&self, tag: &str) -> Result<(), Unavailable> {
        self.lock()?
            .execute("DELETE FROM cache WHERE tag=?1", [tag])?;
        Ok(())
    }
}
