#[cfg(unix)]
pub(super) fn listen() -> Result<impl Future<Output = ()>, &'static str> {
    use tokio::signal::unix::{SignalKind, signal};
    let error = |_| "Shutdown signal unavailable.";
    let mut stop = signal(SignalKind::terminate()).map_err(error)?;
    let mut interrupt = signal(SignalKind::interrupt()).map_err(error)?;
    Ok(async move {
        tokio::select! {
            _ = stop.recv() => (),
            _ = interrupt.recv() => (),
        }
    })
}

#[cfg(not(unix))]
pub(super) fn listen() -> Result<impl Future<Output = ()>, &'static str> {
    Ok(async {
        let _ = tokio::signal::ctrl_c().await;
    })
}
