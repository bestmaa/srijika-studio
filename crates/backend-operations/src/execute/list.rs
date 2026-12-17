use super::{Call, Param, Result, Scope, Transaction, Value, access, json, query};

pub(super) async fn run(
    db: &mut dyn Transaction,
    call: &Call<'_>,
    scope: &Scope,
    mut plan: query::Plan,
) -> Result<Value> {
    let limit = plan.bind(Param::BigInt(plan.limit + 1));
    let offset = plan.bind(Param::BigInt(plan.offset));
    let sql = format!(
        "SELECT * FROM {}{} ORDER BY {} LIMIT {limit} OFFSET {offset}",
        plan.table, plan.condition, plan.sort
    );
    let rows = db.query(&sql, &plan.params).await?;
    let more = rows.len() > plan.limit as usize;
    let data: Vec<_> = rows
        .into_iter()
        .take(plan.limit as usize)
        .map(|row| access::project(row, call, scope))
        .collect();
    Ok(json!({"data":data,"page":{"limit":plan.limit,"offset":plan.offset,"hasMore":more}}))
}
