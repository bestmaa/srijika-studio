use super::{Book, CAPACITY, Config, Phase};
use crate::{Error, Result};
use std::collections::HashSet;
mod payload;
pub(crate) use payload::{Payload, encode};

pub(super) fn id(key: &str) -> bool {
    key.len() <= 200 && !key.trim().is_empty() && !key.chars().any(char::is_control)
}

impl Book {
    pub(crate) fn validate<T: Payload>(&self, policy: Config) -> Result<()> {
        if self.version != 1 || self.config != policy || self.jobs.len() > CAPACITY {
            return Err(Error::Unavailable);
        }
        let (mut ids, mut tokens) = (HashSet::new(), HashSet::new());
        for job in &self.jobs {
            let reused = matches!(&job.phase, Phase::Leased { token, .. } if !tokens.insert(token));
            if reused || !id(&job.id) || !ids.insert(&job.id) || !job.valid(policy) {
                return Err(Error::Unavailable);
            }
            payload::validate::<T>(&job.payload)?;
        }
        (tokens.len() <= policy.concurrency)
            .then_some(())
            .ok_or(Error::Unavailable)
    }
}
