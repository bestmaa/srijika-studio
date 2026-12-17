use super::Endpoint;
use crate::Call;
use serde_json::Value;
pub(crate) struct Job {
    pub(super) endpoint: Endpoint,
    pub(super) id: Option<String>,
    pub(super) input: Value,
    pub(super) actor: Value,
    pub(super) query: Vec<(String, String)>,
}
mod authorize;
impl Job {
    pub(crate) fn call(&self) -> Call<'_> {
        let Endpoint { resource, name, .. } = &self.endpoint;
        Call {
            resource,
            operation: name,
            route: &resource.operations[name],
            id: self.id.as_deref(),
            input: &self.input,
            query: &self.query,
            actor: &self.actor,
        }
    }
}
