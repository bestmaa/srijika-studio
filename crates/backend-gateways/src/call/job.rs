use crate::{Error, Result, client::Entry};
use std::{sync::Arc, time::Duration};
use tokio::sync::{OwnedSemaphorePermit, oneshot};
use tokio::time::Instant;
use tokio_util::sync::CancellationToken;
mod exchange;
mod scope;

// The task owns the permit through child cleanup, including after the caller drops its future.
pub(super) async fn run(
    entry: Arc<Entry>,
    shutdown: CancellationToken,
    permit: OwnedSemaphorePermit,
    body: Vec<u8>,
) -> Result<Vec<u8>> {
    let (mut sender, receiver) = oneshot::channel();
    let deadline = Instant::now() + Duration::from_millis(entry.spec.timeout_ms.into());
    tokio::spawn(async move {
        let mut scope = scope::Scope {
            sender: &mut sender,
            shutdown,
            deadline,
        };
        let result = scope.exchange(&entry.target, body).await;
        drop(permit);
        let _ = sender.send(result);
    });
    receiver.await.map_err(|_| Error::FAILED)?
}
