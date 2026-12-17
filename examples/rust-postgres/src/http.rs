use crate::App;
use axum::extract::{Request, State};
use axum::response::Response;
use srijika_identity::Outcome;
use std::sync::Arc;
use tokio::sync::Semaphore;
mod dispatch;
mod input;
mod output;
mod panel;
mod probe;
mod trace;
pub(crate) use panel::Panel;
pub use trace::handle;
type Host = (Arc<App>, Arc<Semaphore>, Option<Arc<Panel>>);
async fn serve(State((service, slots, panel)): State<Host>, request: Request) -> Response {
    if request.method() == "GET" && request.uri().path() == "/readyz" {
        return probe::respond(&service.health, &slots).await;
    }
    let Ok(_slot) = slots.try_acquire() else {
        return output::failure(503, "Service busy.");
    };
    if let Some(response) = panel.and_then(|p| p.serve(&request)) {
        return response;
    }
    dispatch::run(&service, request).await
}
