use crate::{Error, Result};
use crate::{binding::Destination, contract::Contract};
use std::sync::Arc;
use tokio::sync::OwnedSemaphorePermit;
use tokio::sync::Semaphore;

pub(crate) struct Entry {
    pub spec: Contract,
    pub target: Destination,
    pub limit: Arc<Semaphore>,
}

impl Entry {
    pub(super) fn new(spec: Contract, target: Destination) -> Arc<Self> {
        let limit = Arc::new(Semaphore::new(spec.concurrency as usize));
        Arc::new(Self {
            spec,
            target,
            limit,
        })
    }
    pub(crate) fn admit(&self) -> Result<OwnedSemaphorePermit> {
        self.limit
            .clone()
            .try_acquire_owned()
            .map_err(|_| Error::BUSY)
    }
}
