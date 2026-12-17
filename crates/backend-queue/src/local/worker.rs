use super::Local;
use crate::book::{Payload, encode};
use crate::{Delivery, Error, Queue, Result, State};

impl<T: Payload> Queue<T> for Local<T> {
    fn enqueue(&self, id: &str, job: T, deadline: u64, now: u64) -> Result<State> {
        let value = encode(job)?;
        self.change(now, true, |b| b.enqueue(id, value, deadline, now))
    }
    fn claim(&self, now: u64) -> Result<Option<Delivery<T>>> {
        self.change(now, true, |b| b.claim(now))
    }
    fn ack(&self, d: &Delivery<T>, now: u64) -> Result<State> {
        self.change(now, false, |b| b.finish(d, now, true))
    }
    fn retry(&self, d: &Delivery<T>, now: u64) -> Result<State> {
        self.change(now, false, |b| b.finish(d, now, false))
    }
    fn status(&self, id: &str, now: u64) -> Result<State> {
        self.change(now, false, |b| b.status(id))
    }
    fn shutdown(&self, now: u64) -> Result<bool> {
        self.state.lock().map_err(|_| Error::Unavailable)?.draining = true;
        self.change(now, false, |b| Ok(b.leased() == 0))
    }
}
