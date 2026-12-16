mod param;
use super::{Bindings, Database, Error, Request, Result, Service, graph};
use serde_json::{Value, json};
pub(super) async fn render<D: Database, B: Bindings>(
    api: &Service<D, B>,
    request: &Request,
    actor: Value,
    graph: bool,
) -> Result<Value> {
    let explore = crate::permits(&actor, "admin.graph");
    if graph {
        if !explore {
            return Err(Error::new(403, "Access denied."));
        }
        let all = api.capabilities(&actor, None, None).await?;
        return Ok(graph::build(all));
    }
    let key = param::get(request, "resource");
    let id = param::get(request, "id");
    let resources = api
        .capabilities(&actor, key.as_deref(), id.as_deref())
        .await?;
    Ok(json!({"resources":resources,"canManage":actor["owner"]==true,"canExplore":explore}))
}
