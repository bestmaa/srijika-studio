use crate::{Bindings, Call, Error, Field, Result, Scope};
use serde_json::{Value, json};
use srijika_storage::{Param, Row, Transaction};
use std::collections::BTreeMap;

mod access;
mod fields;
mod list;
pub(crate) mod permission;
mod query;
mod record;
mod writes;

pub(crate) async fn execute(
    db: &mut dyn Transaction,
    call: &Call<'_>,
    scope: &Scope,
    bindings: &impl Bindings,
) -> Result<Value> {
    let plan = query::build(call, scope)?;
    if call.operation == "list" {
        return list::run(db, call, scope, plan).await;
    }
    match record::run(db, call, scope, bindings, plan).await? {
        Some(row) => Ok(json!({"data": access::project(row, call, scope)})),
        None => Ok(json!({})),
    }
}

#[cfg(test)]
mod fixture;
