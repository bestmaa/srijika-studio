use crate::{Bindings, Reply, Result, Scope, execute::execute, routes::Job};
use srijika_storage::{Database, Fault};
use std::sync::{Arc, OnceLock};
pub async fn run(
    db: &impl Database,
    hooks: Arc<impl Bindings>,
    job: Job,
    scope: Scope,
) -> Result<Reply> {
    let rejected = Arc::new(OnceLock::new());
    let reason = rejected.clone();
    let status = job.call().route.success;
    let result = db
        .transaction(move |tx| {
            Box::pin(async move {
                execute(tx, &job.call(), &scope, hooks.as_ref())
                    .await
                    .map_err(|error| {
                        let _ = reason.set(error);
                        Fault::Cancelled
                    })
            })
        })
        .await;
    let body = result.map_err(|fault| rejected.get().cloned().unwrap_or_else(|| fault.into()))?;
    Ok(Reply::success(status, body))
}
