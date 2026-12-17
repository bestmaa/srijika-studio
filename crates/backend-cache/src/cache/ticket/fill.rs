use super::{Entry, MAX_BYTES, Row, Ticket, Version};

impl Ticket<'_> {
    pub fn fill(self, row: &Row) {
        let Ok(body) = serde_json::to_vec(row) else {
            return;
        };
        if row.is_empty() || body.len() > MAX_BYTES {
            return;
        }
        let Ok(mut current) = self.backend.version.lock() else {
            return;
        };
        // A concurrent commit fences out every fill begun before invalidation.
        if self.seen != *current {
            return;
        }
        let entry = Entry {
            key: self.key.id,
            tag: self.key.tag,
            expires_ms: self.key.expires,
            body,
        };
        if self.backend.provider.write(entry).is_err() {
            *current = Version::fresh();
        }
    }
}
