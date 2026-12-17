use crate::{Outcome, auth, local::Settings, session, team};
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
    let (module, action) = path(request)
        .strip_prefix("/api/_modules/")
        .and_then(|s| s.split_once('/'))
        .ok_or_else(|| Error::new(404, "Unknown route."))?;
    let lock = "SELECT pg_advisory_xact_lock(hashtext('srijika.backend.modules'))";
    tx.execute(lock, &[]).await?;
    let user = session::current(tx, request).await?;
    let actor = user.as_ref();
    if module == "auth" {
        let dir = &settings.installation;
        return auth::handle(tx, dir, request, actor, action, settings.local_http).await;
    }
    team::handle(tx, request, actor, module, action, &settings.routes).await
}
