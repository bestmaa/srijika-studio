use super::Endpoint;
use crate::{Error, Result};
mod check;
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Alias {
    operation: String,
    method: String,
    path: String,
}
pub(crate) fn register(routes: &mut Vec<Endpoint>, raw: &str) -> Result<()> {
    let aliases: Vec<Alias> = serde_json::from_str(raw).map_err(|_| Error::internal())?;
    for alias in aliases {
        let mut endpoint = routes
            .iter()
            .find(|r| {
                r.alias.is_none() && format!("{}.{}", r.resource.id, r.name) == alias.operation
            })
            .cloned()
            .ok_or_else(Error::internal)?;
        if !check::valid(&alias, &endpoint, routes) {
            return Err(Error::internal());
        }
        endpoint.alias = Some(alias.path);
        routes.push(endpoint);
    }
    Ok(())
}
