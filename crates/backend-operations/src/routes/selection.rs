use super::{Endpoint, Job};
use crate::{Error, Request, Result};
use serde_json::Value;
mod decode;
pub(crate) fn select(all: &[Endpoint], request: Request, actor: Value) -> Result<Job> {
    let path = request.path.split('?').next().unwrap_or_default();
    let query = request.params().collect();
    for endpoint in all {
        let route = &endpoint.resource.operations[&endpoint.name];
        if route.method != request.method {
            continue;
        }
        if let Some(id) = decode::matches(endpoint.path(), path) {
            return Ok(Job {
                endpoint: endpoint.clone(),
                id: id.map(decode::parse).transpose()?,
                query,
                actor,
                input: request.body,
            });
        }
    }
    Err(Error::new(404, "Unknown operation."))
}
