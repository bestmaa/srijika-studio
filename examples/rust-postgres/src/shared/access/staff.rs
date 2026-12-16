use super::{Call, Error, Result, Scope};
pub(super) fn policy(call: &Call<'_>) -> Result<Scope> {
    if call.actor["owner"] == true || call.actor["username"] != "limited.staff" {
        return Ok(Scope::default());
    }
    if call.resource.id != "orders" || !matches!(call.operation, "list" | "read" | "update") {
        return Err(Error::denied());
    }
    Ok(Scope {
        filter: serde_json::Map::from_iter([("note".into(), "Beta updated".into())]),
        readable: Some(vec!["id".into(), "note".into()]),
        writable: Some(vec![]),
    })
}
