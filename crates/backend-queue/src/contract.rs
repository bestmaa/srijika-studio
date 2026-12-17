use crate::Result;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum State {
    Pending,
    Leased,
    Done,
    Exhausted,
    Expired,
}

pub struct Delivery<T> {
    pub id: String,
    pub payload: T,
    pub attempt: u32,
    pub deadline_ms: u64,
    pub lease_until_ms: u64,
    pub token: String,
}

/// All timestamps are Unix milliseconds. Use the immutable ID to deduplicate effects.
pub trait Queue<T>: Send + Sync {
    fn enqueue(&self, id: &str, payload: T, deadline_ms: u64, now_ms: u64) -> Result<State>;
    fn claim(&self, now_ms: u64) -> Result<Option<Delivery<T>>>;
    fn ack(&self, job: &Delivery<T>, now_ms: u64) -> Result<State>;
    fn retry(&self, job: &Delivery<T>, now_ms: u64) -> Result<State>;
    fn status(&self, id: &str, now_ms: u64) -> Result<State>;
    fn shutdown(&self, now_ms: u64) -> Result<bool>;
}
