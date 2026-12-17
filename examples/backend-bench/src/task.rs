use crate::{
    Host,
    batch::{Batch, Kind},
};
use srijika_gateways::Client;
use std::{sync::Arc, time::Instant};
mod queue;
mod work;

#[derive(Clone)]
pub enum Task {
    Json(Arc<Vec<u8>>),
    Gateway(Client),
    Queue(Arc<queue::Jobs>),
}
impl Task {
    pub fn new(host: &Host, batch: &Batch) -> Option<Self> {
        Some(match batch.kind {
            Kind::Json => Self::Json(host.input.clone()),
            Kind::Gateway => Self::Gateway(host.client.clone()),
            Kind::Queue => Self::Queue(Arc::new(queue::open(batch.concurrency)?)),
        })
    }
    pub async fn measure(self, n: usize, start: Instant) -> (i64, u128) {
        let output = work::one(self, n).await.unwrap_or(-1);
        (output, start.elapsed().as_nanos())
    }
}
