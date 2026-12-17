use crate::App;
use axum::{
    extract::{Request, State},
    response::Response,
};
use srijika_identity::Outcome;
use std::sync::Arc;
use tokio::sync::Semaphore;
mod dispatch;
mod input;
mod output;
mod probe;
mod trace;
pub use trace::handle;
type Host = (Arc<App>, Arc<Semaphore>);
async fn serve(State((service, slots)): State<Host>, request: Request) -> Response {
    if request.method() == "GET" && request.uri().path() == "/readyz" {
        return probe::respond(&service.health, &slots).await;
    }
    let Ok(_slot) = slots.try_acquire() else {
        return output::failure(503, "Service busy.");
    };
    dispatch::run(&service, request).await
}
