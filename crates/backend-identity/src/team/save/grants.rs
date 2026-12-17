use crate::team::{catalog, input};
use serde_json::Value;
use srijika_operations::Result;
use std::collections::HashSet;

pub(super) fn validate<'a>(permissions: &'a Value, routes: &[String]) -> Result<Vec<&'a str>> {
    let codes = catalog::permissions(routes);
    let grants = input::distinct(permissions, codes.len())?;
    let allowed: HashSet<_> = codes.into_iter().collect();
    if !grants.iter().all(|grant| allowed.contains(grant)) {
        return Err(input::invalid());
    }
    Ok(grants)
}

#[cfg(test)]
mod tests;
