use super::{login, recovery, reset, session, setup};
use crate::{Installation, Outcome, User};
use serde_json::json;
use srijika_operations::{Error, Request, Result};
use srijika_storage::Transaction;

pub(crate) async fn handle(
    tx: &mut dyn Transaction,
    installation: &Installation,
    request: &Request,
    user: Option<&User>,
    action: &str,
    local_http: bool,
) -> Result<Outcome> {
    let body = &request.body;
    let actor = user.map_or("setup", |u| u.id.as_str());
    let signed = || user.ok_or_else(|| Error::new(401, "Sign in first."));
    match (request.method.as_str(), action) {
        ("GET", "status") => setup::inspect(tx, installation).await,
        ("POST", "bootstrap") => setup::bootstrap(tx, installation, body, actor).await,
        ("POST", "recover") => recovery::recover(tx, body, actor).await,
        ("POST", "sign-in") => login::run(tx, request, local_http).await,
        ("POST", "sign-out") => session::logout(tx, request, signed()?, local_http).await,
        ("GET", "me") => Ok(Outcome::data(json!(signed()?))),
        ("POST", "reset") => reset::run(tx, body, signed()?).await,
        _ => Err(Error::new(404, "Unknown route.")),
    }
}
