use crate::{Response, failure, output};
use srijika_service::{Memory, Request, Service};
use tokio::sync::{OwnedMutexGuard, OwnedSemaphorePermit, oneshot};
use tokio::{task, time::Instant};

pub async fn dispatch(
    mut service: OwnedMutexGuard<Service<Memory>>,
    request: Request,
    until: Instant,
    permit: OwnedSemaphorePermit,
) -> Response {
    let (sender, reply) = oneshot::channel();
    task::spawn_blocking(move || {
        let _slot = permit;
        let active = || !sender.is_closed() && Instant::now() < until;
        let result = service.dispatch_while(request, active);
        drop(service);
        let _ = sender.send(output::encode(result));
    });
    reply
        .await
        .unwrap_or_else(|_| failure(500, "Internal error."))
}
