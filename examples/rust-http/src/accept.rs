use std::{io, sync::Arc};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{OwnedSemaphorePermit, Semaphore};

pub async fn next(
    listener: &TcpListener,
    free: Arc<Semaphore>,
) -> io::Result<(OwnedSemaphorePermit, TcpStream)> {
    let slot = free.acquire_owned().await.expect("connection pool");
    let (socket, _) = listener.accept().await?;
    Ok((slot, socket))
}
