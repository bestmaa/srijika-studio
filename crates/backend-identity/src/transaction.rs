use crate::{Outcome, local::Settings, routes};
use srijika_operations::{Request, Result};
use srijika_storage::{Database, Fault};
use std::sync::{Arc, OnceLock};
pub(crate) async fn module(
    db: &impl Database,
    settings: Arc<Settings>,
    req: Request,
) -> Result<Outcome> {
    let rejected = Arc::new(OnceLock::new());
    let reason = rejected.clone();
    let result = db
        .transaction(move |tx| {
            Box::pin(async move {
                routes::run(tx, &settings, &req).await.map_err(|error| {
                    let _ = reason.set(error);
                    Fault::Cancelled
                })
            })
        })
        .await;
    result.map_err(|fault| rejected.get().cloned().unwrap_or_else(|| fault.into()))
}
