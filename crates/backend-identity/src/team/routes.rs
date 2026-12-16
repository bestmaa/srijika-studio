use super::{assign, audit, directory, matrix, save};
use crate::auth::{owner, signed, strict};
use crate::{Outcome, User};
use srijika_operations::{Error, Request, Result};
use srijika_storage::Transaction;

pub(crate) async fn handle(
    tx: &mut dyn Transaction,
    request: &Request,
    user: Option<&User>,
    module: &str,
    action: &str,
    routes: &[String],
) -> Result<Outcome> {
    let body = &request.body;
    let admin = || owner(user);
    match (module, request.method.as_str(), action) {
        ("audit", "GET", "list") => audit::list(tx, body, strict(user)?).await,
        ("roles", "GET", "matrix") => matrix::read(tx, body, signed(user)?).await,
        ("roles", "GET", "list") => directory::list(tx, routes, admin()?).await,
        ("roles", "POST", "assign") => assign::apply(tx, body, admin()?).await,
        ("roles", "POST", "department") => save::department(tx, body, admin()?).await,
        ("roles", "POST", "role") => save::role(tx, body, admin()?, routes).await,
        _ => Err(Error::new(404, "Unknown route.")),
    }
}
