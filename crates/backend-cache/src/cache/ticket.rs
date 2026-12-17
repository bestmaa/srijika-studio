use super::{Backend, Key, Version};
use crate::{Entry, MAX_BYTES, Row};
mod fill;

pub(super) struct Ticket<'a> {
    pub backend: &'a Backend,
    pub seen: Version,
    pub key: Key,
}
impl Ticket<'_> {
    pub fn hit(&self, now: u64) -> Option<Row> {
        let mut current = self.backend.version.lock().ok()?;
        if self.seen != *current {
            return None;
        }
        match self.backend.provider.read(&self.key.id, now) {
            Ok(None) => return None,
            Ok(Some(entry)) if self.key.valid(&entry, now) => {
                if let Ok(row) = serde_json::from_slice::<Row>(&entry.body) {
                    return Some(row);
                }
            }
            _ => {}
        }
        *current = Version::fresh();
        None
    }
}
