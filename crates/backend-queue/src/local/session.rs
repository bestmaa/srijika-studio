use super::{Book, Session, Snapshot};
use crate::{Error, Result};
impl Session {
    pub(super) fn new(book: Book) -> Self {
        Self {
            book,
            draining: false,
            failed: false,
        }
    }
    pub(super) fn publish(&mut self, storage: &Option<Snapshot>, next: Book) -> Result<()> {
        if next != self.book {
            if let Some(store) = storage
                && store.save(&next).is_err()
            {
                self.failed = true;
                return Err(Error::Unavailable);
            }
            self.book = next;
        }
        Ok(())
    }
}
