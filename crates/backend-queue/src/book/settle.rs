use super::{Book, Phase, State};
use crate::{Delivery, Error, Result};

impl Book {
    pub(crate) fn finish<T>(&mut self, d: &Delivery<T>, now: u64, success: bool) -> Result<State> {
        let job = self
            .jobs
            .iter_mut()
            .find(|job| job.id == d.id)
            .ok_or(Error::Missing)?;
        let active = matches!(&job.phase, Phase::Leased { token, .. } if *token == d.token);
        if !active || job.attempts != d.attempt {
            return Err(Error::Stale);
        }
        if success {
            job.phase = Phase::Done;
        } else {
            job.retry(now.saturating_add(self.config.retry_ms), self.config);
        }
        Ok(job.phase.state())
    }
}
