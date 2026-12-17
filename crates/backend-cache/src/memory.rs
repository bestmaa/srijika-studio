mod store;
use crate::{Entry, Provider, Unavailable};
use std::collections::HashMap;
use std::sync::Mutex;

#[derive(Default)]
pub struct Memory(Mutex<HashMap<String, Entry>>);
impl Provider for Memory {
    fn read(&self, key: &str, now: u64) -> Result<Option<Entry>, Unavailable> {
        let mut rows = self.0.lock().map_err(|_| Unavailable)?;
        rows.retain(|_, entry| entry.expires_ms > now);
        Ok(rows.get(key).cloned())
    }
    fn write(&self, entry: Entry) -> Result<(), Unavailable> {
        self.insert(entry)
    }
    fn invalidate(&self, tag: &str) -> Result<(), Unavailable> {
        self.0
            .lock()
            .map_err(|_| Unavailable)?
            .retain(|_, v| v.tag != tag);
        Ok(())
    }
}
