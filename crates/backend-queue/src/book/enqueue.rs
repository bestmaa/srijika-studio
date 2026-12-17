use super::{Book, CAPACITY, Entry, State};
use crate::{Error, Result};

impl Book {
    pub(crate) fn enqueue(
        &mut self,
        id: &str,
        value: serde_json::Value,
        deadline: u64,
        now: u64,
    ) -> Result<State> {
        if let Some(job) = self.jobs.iter().find(|j| j.id == id) {
            if job.payload != value {
                return Err(Error::Conflict);
            }
            return Ok(job.phase.state());
        }
        if !(1..=crate::config::MAX_TIME).contains(&deadline) || !super::validate::id(id) {
            return Err(Error::Invalid);
        }
        if self.jobs.len() >= CAPACITY {
            return Err(Error::Full);
        }
        let job = Entry::new(id, value, deadline, now);
        let state = job.phase.state();
        self.jobs.push(job);
        Ok(state)
    }
}
