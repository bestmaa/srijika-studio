use super::{Entry, Sqlite, Unavailable};
use crate::{CAPACITY, MAX_BYTES};
use rusqlite::ToSql;
impl Sqlite {
    pub(super) fn insert(&self, item: Entry) -> Result<(), Unavailable> {
        if item.body.len() > MAX_BYTES {
            return Err(Unavailable);
        }
        let mut db = self.lock()?;
        let tx = db.transaction()?;
        let expiry = i64::try_from(item.expires_ms).map_err(|_| Unavailable)?;
        let key = &item.key as &dyn ToSql;
        tx.execute(
            "INSERT OR REPLACE INTO cache(key,tag,expires,body) VALUES(?1,?2,?3,?4)",
            [key, &item.tag, &expiry, &item.body],
        )?;
        tx.execute(
            "DELETE FROM cache WHERE key IN (
                SELECT key FROM cache ORDER BY expires DESC LIMIT -1 OFFSET ?1
            )",
            [CAPACITY as i64],
        )?;
        Ok(tx.commit()?)
    }
}
