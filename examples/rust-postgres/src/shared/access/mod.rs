use serde_json::Value;
use srijika_operations::{Call, Error, Request, Result, Scope};
mod staff;
mod token;
pub async fn identify(request: &Request) -> Result<Value> {
    Ok(token::actor(request).map_or(Value::Null, Value::from))
}
pub fn reader(call: &Call<'_>) -> Result<Scope> {
    match call.actor.as_str() {
        None if call.actor.is_object() => staff::policy(call),
        Some("editor" | "reader") => Ok(Scope::default()),
        Some("scoped") if call.resource.id == "orders" => Ok(Scope {
            filter: serde_json::Map::from_iter([("note".into(), "Beta updated".into())]),
            readable: Some(vec!["id".into(), "note".into()]),
            writable: Some(vec![]),
        }),
        _ => Err(Error::denied()),
    }
}
pub fn editor(call: &Call<'_>) -> Result<Scope> {
    if call.actor.is_object() {
        staff::policy(call)
    } else if call.actor == "editor" {
        Ok(Scope::default())
    } else {
        Err(Error::denied())
    }
}
