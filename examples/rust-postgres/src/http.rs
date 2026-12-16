use crate::App;
use axum::{
    extract::{Request, State},
    response::Response,
};
use srijika_identity::Outcome;
use srijika_operations::Error;
use std::{sync::Arc, time::Duration};
use tokio::sync::Semaphore;
mod input;
mod output;
type Host = (Arc<App>, Arc<Semaphore>);
pub async fn handle(State((service, slots)): State<Host>, request: Request) -> Response {
    let Ok(_slot) = slots.try_acquire() else {
        return output::failure(503, "Service busy.");
    };
    let work = async {
        match input::parse(request).await {
            Ok(message) => service.dispatch(message).await,
            Err(error) => Outcome::new(error.into()),
        }
    };
    let reply = tokio::time::timeout(Duration::from_secs(12), work)
        .await
        .unwrap_or_else(|_| Outcome::new(Error::new(504, "Request cancelled.").into()));
    output::encode(reply)
}
