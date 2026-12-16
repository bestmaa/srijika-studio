use super::{Bindings, Database, Result, Service};
use crate::{Error, execute::permission::capability};
use serde_json::{Value, json};
mod query;
impl<D: Database, B: Bindings> Service<D, B> {
    pub async fn capabilities(
        &self,
        actor: &Value,
        resource: Option<&str>,
        id: Option<&str>,
    ) -> Result<Value> {
        if !query::valid(&self.routes, resource, id) {
            return Err(Error::new(404, "Unknown record or resource."));
        }
        let mut result = json!({});
        let canonical = self.routes.iter().filter(|r| r.alias.is_none());
        for route in canonical.filter(|r| resource.is_none_or(|n| n == r.resource.id)) {
            let call = query::call(route, actor, id);
            let grant = capability(&self.db, &*self.bindings, &self.routes, call).await?;
            if let Some(fields) = grant {
                result[&route.resource.id]["operations"][&route.name] = json!({"fields":fields});
            }
        }
        Ok(result)
    }
}
