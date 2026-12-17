use super::Book;
use crate::{Delivery, Result};
use serde::de::DeserializeOwned;
mod expiry;
mod lease;

impl Book {
    pub(crate) fn claim<T: DeserializeOwned>(&mut self, now: u64) -> Result<Option<Delivery<T>>> {
        if self.leased() >= self.config.concurrency {
            return Ok(None);
        }
        self.jobs
            .iter_mut()
            .find(|job| job.ready(now))
            .map(|job| job.lease(now, self.config.lease_ms))
            .transpose()
    }
}
