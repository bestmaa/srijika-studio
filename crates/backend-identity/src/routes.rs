use crate::{Outcome, auth, local::Settings, session};
use srijika_operations::{Error, Request, Result};
use srijika_storage::Transaction;
pub(crate) fn path(request: &Request) -> &str {
    request.path.split('?').next().unwrap_or_default()
}
pub(crate) async fn run(
    tx: &mut dyn Transaction,
    settings: &Settings,
    request: &Request,
) -> Result<Outcome> {
    let action = path(request)
        .strip_prefix("/api/_modules/auth/")
        .ok_or_else(|| Error::new(404, "Unknown route."))?;
    let lock = "SELECT pg_advisory_xact_lock(hashtext('srijika.backend.modules'))";
    tx.execute(lock, &[]).await?;
    let actor = session::current(tx, request).await?;
    auth::handle(
        tx,
        &settings.installation,
        request,
        actor.as_ref(),
        action,
        settings.local_http,
    )
    .await
}
