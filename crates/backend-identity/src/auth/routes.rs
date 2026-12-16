use super::{login, management, recovery, session, setup, signed};
use crate::{Installation, Outcome, User};
use serde_json::json;
use srijika_operations::{Request, Result};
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
    match (request.method.as_str(), action) {
        ("GET", "status") => setup::inspect(tx, installation).await,
        ("POST", "bootstrap") => setup::bootstrap(tx, installation, body, actor).await,
        ("POST", "recover") => recovery::recover(tx, body, actor).await,
        ("POST", "sign-in") => login::run(tx, request, local_http).await,
        ("POST", "sign-out") => session::logout(tx, request, signed(user)?, local_http).await,
        ("GET", "me") => Ok(Outcome::data(json!(signed(user)?))),
        _ => management::run(tx, request, user, action).await,
    }
}
