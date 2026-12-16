use crate::{Request, Resource, Result, Route};
use serde_json::Value;
use srijika_storage::{Row, Transaction};
#[derive(Clone, Copy)]
pub struct Call<'a> {
    pub resource: &'a Resource,
    pub operation: &'a str,
    pub route: &'a Route,
    pub id: Option<&'a str>,
    pub input: &'a Value,
    pub query: &'a [(String, String)],
    pub actor: &'a Value,
}
use crate::Scope;
pub trait Bindings: Send + Sync + 'static {
    fn authenticate(&self, request: &Request) -> impl Future<Output = Result<Value>> + Send;
    fn allow(&self, _actor: &Value, _method: &str, _template: &str) -> bool {
        true
    }
    fn scope(&self, call: &Call<'_>) -> Result<Scope>;
    fn action(
        &self,
        db: &mut dyn Transaction,
        call: &Call<'_>,
        row: Row,
    ) -> impl Future<Output = Result<Row>> + Send;
}
