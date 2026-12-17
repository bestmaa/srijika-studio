use super::{Fault, Result, Statement, Store};
use std::collections::BTreeSet;
pub(super) fn describe(
    stmt: &Statement<'_>,
    store: &Store,
    sql: &str,
) -> Result<Vec<(String, String)>> {
    let mut columns = Vec::new();
    let mut seen = BTreeSet::new();
    for column in stmt.columns_with_metadata() {
        let name = column.name();
        if !seen.insert(name.to_owned()) {
            return Err(Fault::Database);
        }
        let kind = store.schema.kind(column.table_name(), column.origin_name());
        let predicate = match name {
            "owner" => sql.contains("owner=1 AS owner"),
            "active" => sql.contains("active=1 AS active"),
            _ => false,
        };
        let fallback = if predicate { "boolean" } else { "" };
        columns.push((name.to_owned(), kind.unwrap_or(fallback).to_owned()));
    }
    Ok(columns)
}
