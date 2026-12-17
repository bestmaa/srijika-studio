use crate::execute::{Call, Result, Scope, query};
use srijika_storage::Database;
pub(super) async fn visible(db: &impl Database, call: &Call<'_>, scope: &Scope) -> Result<bool> {
    let plan = query::build(call, scope)?;
    let sql = format!(
        "SELECT 1 AS visible FROM {}{} LIMIT 1",
        plan.table, plan.condition
    );
    let exists = db
        .transaction(move |tx| {
            Box::pin(async move {
                let rows = tx.query(&sql, &plan.params).await?;
                Ok(!rows.is_empty())
            })
        })
        .await?;
    Ok(exists)
}
