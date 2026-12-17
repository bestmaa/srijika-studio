use super::catalog;
use crate::{Outcome, User};
use serde_json::json;
use srijika_operations::Result;
use srijika_storage::Transaction;

pub(super) async fn list(
    tx: &mut dyn Transaction,
    routes: &[String],
    _owner: &User,
) -> Result<Outcome> {
    let permissions = catalog::permissions(routes);
    let routes = routes
        .iter()
        .map(|r| catalog::describe(r))
        .collect::<Result<Vec<_>>>()?;
    let groups = "SELECT id,name FROM srijika_data.departments";
    let roles = "SELECT id,name FROM srijika_data.roles";
    let links = "SELECT id,account,role,department FROM srijika_data.memberships";
    let grants = "SELECT id,role,code FROM srijika_data.permissions";
    Ok(Outcome::data(json!({
        "departments":tx.query(groups,&[]).await?,
        "roles":tx.query(roles,&[]).await?,
        "memberships":tx.query(links,&[]).await?,
        "grants":tx.query(grants,&[]).await?,
        "permissions":permissions,
        "routes":routes
    })))
}
