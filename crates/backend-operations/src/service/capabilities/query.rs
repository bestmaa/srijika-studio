use crate::{Call, routes::Endpoint};
use serde_json::Value;
pub(super) fn valid(routes: &[Endpoint], resource: Option<&str>, id: Option<&str>) -> bool {
    if let Some(raw) = id
        && (resource.is_none() || raw.len() != 36 || uuid::Uuid::parse_str(raw).is_err())
    {
        return false;
    }
    resource.is_none_or(|name| routes.iter().any(|r| r.resource.id == name))
}
pub(super) fn call<'a>(r: &'a Endpoint, actor: &'a Value, id: Option<&'a str>) -> Call<'a> {
    let route = &r.resource.operations[&r.name];
    Call {
        resource: &r.resource,
        operation: &r.name,
        route,
        actor,
        id: id.filter(|_| route.path.contains("/:id")),
        input: &Value::Null,
        query: &[],
    }
}
