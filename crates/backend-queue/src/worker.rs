use crate::{Delivery, Error, Queue, Result, State};

/// Claim one job. The handler must stop by the lease deadline and deduplicate by ID.
/// A failed handler schedules a retry. A failed acknowledgement leaves recovery to the queue.
pub fn run_one<T>(
    queue: &dyn Queue<T>,
    now: impl Fn() -> u64,
    handle: impl FnOnce(&Delivery<T>) -> Result<()>,
) -> Result<Option<State>> {
    let Some(job) = queue.claim(now())? else {
        return Ok(None);
    };
    if now() >= job.lease_until_ms {
        return Err(Error::Stale);
    }
    if handle(&job).is_ok() {
        queue.ack(&job, now()).map(Some)
    } else {
        queue.retry(&job, now()).map(Some)
    }
}
