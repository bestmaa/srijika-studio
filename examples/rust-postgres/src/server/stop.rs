#[cfg(unix)]
pub async fn wait() {
    use tokio::signal::unix::{SignalKind, signal};
    let mut stop = signal(SignalKind::terminate()).expect("termination signal");
    tokio::select! {_=stop.recv()=>(),_=tokio::signal::ctrl_c()=>()}
}
#[cfg(not(unix))]
pub async fn wait() {
    let _ = tokio::signal::ctrl_c().await;
}
