use super::{Bindings, Call, Result, Row, Scope, Transaction, query, writes};
mod action;
mod read;

pub(super) async fn run(
    db: &mut dyn Transaction,
    call: &Call<'_>,
    scope: &Scope,
    bindings: &impl Bindings,
    plan: query::Plan,
) -> Result<Option<Row>> {
    if call.operation == "create" {
        return writes::run(db, call, scope, plan).await.map(Some);
    }
    let target = format!("{}{}", plan.table, plan.condition);
    let row = read::get(db, call, &target, &plan.params).await?;
    match call.operation {
        "read" => Ok(Some(row)),
        "update" => writes::run(db, call, scope, plan).await.map(Some),
        "delete" => {
            db.execute(&format!("DELETE FROM {target}"), &plan.params)
                .await?;
            Ok(None)
        }
        _ => action::run(db, call, row, bindings).await.map(Some),
    }
}

#[cfg(test)]
mod tests;
