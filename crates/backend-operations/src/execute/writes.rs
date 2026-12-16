use super::{Call, Error, Result, Row, Scope, Transaction, query};
mod sql;
mod values;

pub(super) async fn run(
    db: &mut dyn Transaction,
    call: &Call<'_>,
    scope: &Scope,
    mut plan: query::Plan,
) -> Result<Row> {
    let values = values::checked(call, scope)?;
    let statement = if call.operation == "create" {
        sql::insert(&mut plan, values)
    } else {
        sql::update(&mut plan, values)
    };
    let sql = format!("{statement} RETURNING *");
    db.query(&sql, &plan.params)
        .await?
        .into_iter()
        .next()
        .ok_or_else(Error::internal)
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod guards;
