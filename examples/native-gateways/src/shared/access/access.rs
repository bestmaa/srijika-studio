use serde_json::Value;
use srijika_operations::{Call, Error, Request, Result, Scope};
// The command is local only. Network hosts must authenticate their caller.
pub async fn local(_: &Request) -> Result<Value> {
    Ok(Value::from("operator"))
}
pub fn operator(call: &Call<'_>) -> Result<Scope> {
    if call.actor == "operator" {
        Ok(Scope::default())
    } else {
        Err(Error::denied())
    }
}
