use super::{account, session};
use crate::{Outcome, record, secret, text};
use srijika_operations::{Request, Result};
use srijika_storage::Transaction;
mod throttle;

pub(super) async fn run(
    tx: &mut dyn Transaction,
    request: &Request,
    local_http: bool,
) -> Result<Outcome> {
    let name = account::normalize(&request.body)?;
    let account = account::find(tx, &name).await?;
    let subject = account.as_ref().map_or("unknown", |a| a.user.id.as_str());
    throttle::check(tx, subject).await?;
    let dummy = format!("{}:{}", "0".repeat(48), "0".repeat(128));
    let stored = account
        .as_ref()
        .map_or(dummy.as_str(), |a| a.verifier.as_str());
    let valid = secret::matches(text(&request.body, "password", 256)?, stored).await?;
    if let Some(a) = account.as_ref().filter(|a| a.active && valid) {
        return session::login(tx, request, &a.user, local_http).await;
    }
    record(tx, "anonymous", "auth.denied", subject).await?;
    Ok(Outcome::denied())
}
