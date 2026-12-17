use super::{Book, Config, Entry, Phase};
use uuid::Uuid;

impl Book {
    pub(crate) fn empty(config: Config) -> Self {
        Self {
            version: 1,
            config,
            jobs: Vec::new(),
        }
    }
}
impl Entry {
    pub(super) fn valid(&self, config: Config) -> bool {
        let n = self.attempts;
        if !(1..=crate::config::MAX_TIME).contains(&self.deadline) || n > config.max_attempts {
            return false;
        }
        match &self.phase {
            Phase::Pending { due } => n < config.max_attempts && *due < self.deadline,
            Phase::Leased { until, token } => {
                n > 0 && *until > 0 && *until <= self.deadline && Uuid::try_parse(token).is_ok()
            }
            Phase::Done => n > 0,
            Phase::Exhausted => n == config.max_attempts,
            Phase::Expired => true,
        }
    }
}
