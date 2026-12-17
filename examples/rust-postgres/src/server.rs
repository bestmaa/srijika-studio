use crate::{App, http, readiness::Readiness};
use axum::Router;
use std::sync::Arc;
use tokio::{net::TcpListener, sync::Semaphore};
mod stop;
pub async fn run(port: u16, root: Option<&str>) -> Result<(), &'static str> {
    let panel = http::Panel::configured(root.is_some())?;
    let health = Readiness::open().await?;
    let listener = TcpListener::bind(("127.0.0.1", port))
        .await
        .map_err(|_| "Listen failed.")?;
    let address = listener.local_addr().map_err(|_| "Address unavailable.")?;
    let service = App::open(root, format!("http://{address}"), health)?;
    let state = (Arc::new(service), Arc::new(Semaphore::new(32)), panel);
    let router = Router::new().fallback(http::handle).with_state(state);
    let shutdown = stop::listen()?;
    println!("http://{address}");
    axum::serve(listener, router)
        .with_graceful_shutdown(shutdown)
        .await
        .map_err(|_| "Server stopped.")
}
