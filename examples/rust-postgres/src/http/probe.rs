use super::{Outcome, Response, Semaphore, output};
use crate::readiness::Readiness;
use serde_json::json;
use srijika_operations::Reply;

pub(super) async fn respond(health: &Readiness, slots: &Semaphore) -> Response {
    let ready = match slots.try_acquire() {
        Ok(_slot) => health.check().await,
        Err(_) => false,
    };
    output::encode(Outcome::new(Reply {
        status: if ready { 200 } else { 503 },
        body: json!({"ready":ready}),
    }))
}
