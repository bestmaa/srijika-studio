use super::{Fault, Result, Row, SqlValue, Store, Value, classify, encode, params_from_iter};
use rusqlite::Statement;
mod cells;
mod columns;
pub(super) fn rows(
    store: &Store,
    stmt: &mut Statement<'_>,
    values: Vec<SqlValue>,
    sql: &str,
) -> Result<Vec<Row>> {
    let columns = columns::describe(stmt, store, sql)?;
    let mut result = Vec::new();
    let mut rows = stmt.query(params_from_iter(values)).map_err(classify)?;
    while let Some(row) = rows.next().map_err(classify)? {
        let mut item = Row::new();
        for (index, (key, kind)) in columns.iter().enumerate() {
            let raw = row.get(index).map_err(classify)?;
            item.insert(key.clone(), cells::decode(raw, kind)?);
        }
        result.push(item);
    }
    Ok(result)
}
