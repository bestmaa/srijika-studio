use crate::book::{Entry, Phase};
use crate::{Delivery, Error, Result};
use serde::de::DeserializeOwned;
use uuid::Uuid;

impl Entry {
    pub(super) fn lease<T: DeserializeOwned>(&mut self, now: u64, ttl: u64) -> Result<Delivery<T>> {
        let until = self.deadline.min(now.saturating_add(ttl));
        let token = Uuid::new_v4().to_string();
        let payload =
            serde_json::from_value(self.payload.clone()).map_err(|_| Error::Unavailable)?;
        self.attempts += 1;
        self.phase = Phase::Leased {
            until,
            token: token.clone(),
        };
        Ok(Delivery {
            id: self.id.clone(),
            payload,
            attempt: self.attempts,
            deadline_ms: self.deadline,
            lease_until_ms: until,
            token,
        })
    }
}
