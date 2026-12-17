use crate::{App, http};
use axum::Router;
use std::sync::Arc;
use tokio::{net::TcpListener, sync::Semaphore};
mod stop;
pub async fn run(service: App, port: u16) -> Result<(), &'static str> {
    let state = (Arc::new(service), Arc::new(Semaphore::new(32)));
    let router = Router::new().fallback(http::handle).with_state(state);
    let listener = TcpListener::bind(("127.0.0.1", port))
        .await
        .map_err(|_| "Listen failed.")?;
    let address = listener.local_addr().map_err(|_| "Address unavailable.")?;
    println!("http://{address}");
    axum::serve(listener, router)
        .with_graceful_shutdown(stop::wait())
        .await
        .map_err(|_| "Server stopped.")
}
