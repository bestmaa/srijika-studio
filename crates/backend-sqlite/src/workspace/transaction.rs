use super::{Fault, Instant, Result, Store};
use crate::sql::classify;
impl Store {
    pub(crate) fn begin(&mut self, deadline: Instant) -> Result<()> {
        if !self.db.is_autocommit() {
            return Err(Fault::Unavailable);
        }
        self.db
            .progress_handler(1000, Some(move || Instant::now() >= deadline))
            .map_err(classify)?;
        self.db.execute_batch("BEGIN IMMEDIATE").map_err(classify)
    }
    pub(crate) fn commit(&mut self, deadline: Instant) -> Result<()> {
        if Instant::now() >= deadline {
            return Err(Fault::Timeout);
        }
        self.db.execute_batch("COMMIT").map_err(classify)
    }
    pub(crate) fn rollback(&mut self) {
        let _ = self.db.progress_handler(0, None::<fn() -> bool>);
        if !self.db.is_autocommit() {
            let _ = self.db.execute_batch("ROLLBACK");
        }
    }
}
