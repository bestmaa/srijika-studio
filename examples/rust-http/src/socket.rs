use hyper::server::conn::http1;
use hyper::service::service_fn;
use hyper_util::rt::{TokioIo, TokioTimer};
use hyper_util::server::graceful::GracefulShutdown;
use std::{convert::Infallible, time::Duration};
use tokio::{net::TcpStream, sync::OwnedSemaphorePermit};

pub fn start(
    (slot, socket): (OwnedSemaphorePermit, TcpStream),
    handler: impl crate::Handler,
    deadline: Duration,
    drain: &GracefulShutdown,
) {
    let service = service_fn(move |req| {
        let fut = handler.call(req);
        async move { Ok::<_, Infallible>(fut.await) }
    });
    let task = http1::Builder::new()
        .timer(TokioTimer::new())
        .header_read_timeout(deadline)
        .serve_connection(TokioIo::new(socket), service);
    let connection = drain.watch(task);
    tokio::spawn(async move {
        let _slot = slot;
        let _ = connection.await;
    });
}
