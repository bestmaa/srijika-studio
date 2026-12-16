use crate::{accept, limits::Config, signals};
use hyper_util::server::graceful::GracefulShutdown;
use std::{io, sync::Arc, time::Duration};
use tokio::{net::TcpListener, sync::Semaphore, time::timeout};

pub async fn listen<F: crate::Handler>(config: Config, host: F) -> io::Result<()> {
    let listener = TcpListener::bind(("127.0.0.1", config.port)).await?;
    let mut stop = std::pin::pin!(signals::stop()?);
    let drain = GracefulShutdown::new();
    let free = Arc::new(Semaphore::new((config.concurrency * 2).max(64)));
    println!("http://{}", listener.local_addr()?);
    loop {
        let pair = tokio::select! {
            biased;
            _ = &mut stop => break,
            next = accept::next(&listener, free.clone()) => next?,
        };
        crate::socket::start(pair, host.clone(), config.deadline, &drain);
    }
    drop(listener);
    timeout(config.deadline + Duration::from_secs(1), drain.shutdown())
        .await
        .map_err(io::Error::other)
}
