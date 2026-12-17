use super::feature::{Notice, Orders};
use srijika_queue::{Error, Queue, Result, State, run_one};
use std::collections::HashSet;
const START: u64 = 1_800_000_000_000;

pub(super) fn place(queue: &dyn Queue<Notice>) -> Result<()> {
    let mut orders = Orders::default();
    orders.mark_ready(26, START, false);
    orders.relay(queue, START)?;
    assert!(orders.ready.is_none() && queue.claim(START)?.is_none());
    orders.mark_ready(27, START, true);
    orders.relay(queue, START)
}

pub(super) fn deliver(queue: &dyn Queue<Notice>) -> Result<()> {
    let mut sent = HashSet::new();
    let first = queue.claim(START)?.expect("ready order");
    assert_eq!(first.payload.order, 27);
    sent.insert(first.id.clone());
    let now = first.lease_until_ms;
    let send = |job: &srijika_queue::Delivery<Notice>| {
        assert!(!sent.insert(job.id.clone()));
        Ok(())
    };
    assert_eq!(run_one(queue, || now, send)?, Some(State::Done));
    assert_eq!(queue.ack(&first, now), Err(Error::Stale));
    assert!(queue.shutdown(now)?);
    Ok(())
}
