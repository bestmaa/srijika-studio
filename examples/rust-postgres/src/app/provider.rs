use super::{Local, Postgres, generated::Hooks};
use serde_json::Value;
use srijika_operations::{Bindings, Call, Request, Result, Scope};
use srijika_storage::{Row, Transaction};
pub(super) struct Provider(pub Option<Local<Postgres>>);
impl Bindings for Provider {
    async fn authenticate(&self, request: &Request) -> Result<Value> {
        let actor = Hooks.authenticate(request).await?;
        if !actor.is_null() || request.headers.contains_key("authorization") {
            return Ok(actor);
        }
        if let Some(local) = &self.0
            && let Some(user) = local.actor(request).await?
        {
            return Ok(serde_json::json!(user));
        }
        Ok(Value::Null)
    }
    fn scope(&self, call: &Call<'_>) -> Result<Scope> {
        Hooks.scope(call)
    }
    async fn action(&self, db: &mut dyn Transaction, call: &Call<'_>, row: Row) -> Result<Row> {
        Hooks.action(db, call, row).await
    }
}
