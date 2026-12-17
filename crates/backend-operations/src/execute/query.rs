use super::{Call, Result, Scope, Value};
mod filters;
mod options;
mod select;
pub(super) use select::Plan;

pub(super) fn build(call: &Call<'_>, scope: &Scope) -> Result<Plan> {
    let mut plan = Plan {
        table: format!("\"srijika_data\".\"{}\"", call.resource.id),
        limit: 25,
        sort: "\"id\" ASC".into(),
        ..Plan::default()
    };
    for (key, value) in &scope.filter {
        plan.equal(&call.resource.fields, key, value)?;
    }
    if let Some(id) = call.id {
        plan.equal(&call.resource.fields, "id", &Value::from(id))?;
    }
    options::parse(&mut plan, call, scope)?;
    Ok(plan)
}

fn sort(name: &str, desc: bool) -> String {
    let order = if desc { "DESC" } else { "ASC" };
    let tie = if name == "id" { "" } else { ", \"id\" ASC" };
    format!("\"{name}\" {order}{tie}")
}

#[cfg(test)]
mod tests;
