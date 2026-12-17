use super::{Entry, Memory, Unavailable};
use crate::{CAPACITY, MAX_BYTES};
impl Memory {
    pub(super) fn insert(&self, entry: Entry) -> Result<(), Unavailable> {
        if entry.body.len() > MAX_BYTES {
            return Err(Unavailable);
        }
        let mut rows = self.0.lock().map_err(|_| Unavailable)?;
        if rows.len() >= CAPACITY && !rows.contains_key(&entry.key) {
            let oldest = rows
                .values()
                .min_by_key(|e| e.expires_ms)
                .ok_or(Unavailable)?;
            let key = oldest.key.clone();
            rows.remove(&key);
        }
        rows.insert(entry.key.clone(), entry);
        Ok(())
    }
}
