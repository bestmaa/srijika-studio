use super::{Bindings, Call, Result, Value};
use crate::routes::Endpoint;
use srijika_storage::Database;
mod fields;
mod record;
pub(crate) async fn capability(
    db: &impl Database,
    bindings: &impl Bindings,
    routes: &[Endpoint],
    call: Call<'_>,
) -> Result<Option<Value>> {
    if !bindings.allow(call.actor, &call.route.method, &call.route.path) {
        return Ok(None);
    }
    let scope = match bindings.scope(&call) {
        Ok(s) => s,
        Err(error) if error.status == 403 => return Ok(None),
        Err(error) => return Err(error),
    };
    if call.id.is_some() && !record::visible(db, &call, &scope).await? {
        return Ok(None);
    }
    Ok(Some(fields::project(routes, &call, &scope)))
}
