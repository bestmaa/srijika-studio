use super::{Notice, Orders};
use srijika_queue::{Queue, Result};

impl Orders {
    pub(crate) fn relay(&mut self, queue: &dyn Queue<Notice>, now: u64) -> Result<()> {
        if let Some((job, deadline)) = &self.outbox {
            let id = format!("order:{}:ready:{}", job.order, job.recipient);
            queue.enqueue(&id, job.clone(), *deadline, now)?;
            self.outbox = None;
        }
        Ok(())
    }
}
