use super::Key;
use crate::{Entry, MAX_BYTES};
impl Key {
    pub(crate) fn valid(&self, entry: &Entry, now: u64) -> bool {
        entry.key == self.id
            && entry.tag == self.tag
            && entry.expires_ms > now
            && entry.expires_ms <= self.expires
            && entry.body.len() <= MAX_BYTES
    }
}
