use super::{Config, Entry, Phase};
use serde_json::Value;

impl Entry {
    pub(super) fn new(id: &str, payload: Value, deadline: u64, due: u64) -> Self {
        Self {
            id: id.to_owned(),
            payload,
            deadline,
            attempts: 0,
            phase: Phase::ready(due, deadline),
        }
    }
    pub(super) fn retry(&mut self, due: u64, config: Config) {
        self.phase = if self.attempts >= config.max_attempts {
            Phase::Exhausted
        } else {
            Phase::ready(due, self.deadline)
        }
    }
    pub(super) fn ready(&self, now: u64) -> bool {
        matches!(self.phase, Phase::Pending { due } if due <= now)
    }
}
