use crate::{App, http};
use axum::Router;
use std::sync::Arc;
use tokio::{net::TcpListener, sync::Semaphore};
mod stop;
pub async fn run(port: u16, root: Option<&str>) -> Result<(), &'static str> {
    let listener = TcpListener::bind(("127.0.0.1", port))
        .await
        .map_err(|_| "Listen failed.")?;
    let address = listener.local_addr().map_err(|_| "Address unavailable.")?;
    let service = App::open(root, format!("http://{address}"))?;
    let state = (Arc::new(service), Arc::new(Semaphore::new(32)));
    let router = Router::new().fallback(http::handle).with_state(state);
    println!("http://{address}");
    axum::serve(listener, router)
        .with_graceful_shutdown(stop::wait())
        .await
        .map_err(|_| "Server stopped.")
}
