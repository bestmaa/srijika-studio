use super::{App, Outcome, Request, Response, input, output};
use srijika_operations::Error;
use std::time::Duration;

pub(super) async fn run(service: &App, request: Request) -> Response {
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
