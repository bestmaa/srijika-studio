use super::{Local, Postgres, generated::Hooks};
use serde_json::Value;
use srijika_operations::{Bindings, Call, Request, Result, Scope};
use srijika_storage::{Row, Transaction};
pub(super) struct Provider(pub Option<Local<Postgres>>);
impl Bindings for Provider {
    async fn authenticate(&self, request: &Request) -> Result<Value> {
        let Some(local) = &self.0 else {
            return Hooks.authenticate(request).await;
        };
        local.check_origin(request)?;
        let actor = Hooks.authenticate(request).await?;
        if !actor.is_null() || request.headers.contains_key("authorization") {
            return Ok(actor);
        }
        Ok(local.principal(request).await?.unwrap_or_default())
    }
    fn allow(&self, actor: &Value, method: &str, template: &str) -> bool {
        !actor.is_object() || srijika_identity::permits(actor, &format!("{method} {template}"))
    }
    fn scope(&self, call: &Call<'_>) -> Result<Scope> {
        Hooks.scope(call)
    }
    async fn action(&self, db: &mut dyn Transaction, call: &Call<'_>, row: Row) -> Result<Row> {
        Hooks.action(db, call, row).await
    }
}
