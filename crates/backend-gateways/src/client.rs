use crate::Bound;
pub(crate) use entry::Entry;
mod entry;
use std::{collections::BTreeMap, sync::Arc};

use tokio_util::sync::CancellationToken;
mod setup;

#[derive(Clone)]
pub struct Client {
    pub(crate) entries: Arc<BTreeMap<String, Arc<Entry>>>,
    pub(crate) shutdown: CancellationToken,
}
impl Client {
    pub fn for_operation<'a>(&'a self, operation: &'a str) -> Bound<'a> {
        Bound {
            client: self,
            operation,
        }
    }
    pub async fn close(&self) {
        self.shutdown.cancel();
        for entry in self.entries.values() {
            let _ = entry.limit.acquire_many(entry.spec.concurrency).await;
        }
    }
}
