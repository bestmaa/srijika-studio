use super::{Endpoint, validation};
use crate::{Error, Resource, Result};
use std::sync::Arc;
pub(crate) fn compile(source: &str) -> Result<Vec<Endpoint>> {
    let resources: Vec<Resource> = serde_json::from_str(source).map_err(|_| Error::internal())?;
    let mut result = Vec::new();
    let mut seen = std::collections::BTreeSet::new();
    for resource in resources {
        if !validation::valid(&resource) || !seen.insert(resource.id.clone()) {
            return Err(Error::internal());
        }
        let resource = Arc::new(resource);
        for name in resource.operations.keys() {
            result.push(Endpoint {
                resource: resource.clone(),
                name: name.clone(),
                alias: None,
            });
        }
    }
    (!result.is_empty())
        .then_some(result)
        .ok_or_else(Error::internal)
}
