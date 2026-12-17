use crate::book::{Book, Phase};
use crate::{Error, Result, State};

impl Book {
    pub(crate) fn leased(&self) -> usize {
        self.jobs
            .iter()
            .filter(|j| matches!(j.phase, Phase::Leased { .. }))
            .count()
    }
    pub(crate) fn sweep(&mut self, now: u64) {
        for job in &mut self.jobs {
            match job.phase {
                Phase::Pending { .. } | Phase::Leased { .. } if job.deadline <= now => {
                    job.phase = Phase::Expired
                }
                Phase::Leased { until, .. } if until <= now => job.retry(until, self.config),
                _ => {}
            }
        }
    }
    pub(crate) fn status(&self, id: &str) -> Result<State> {
        self.jobs
            .iter()
            .find(|j| j.id == id)
            .map(|j| j.phase.state())
            .ok_or(Error::Missing)
    }
}
