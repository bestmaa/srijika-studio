use crate::workspace::Store;
type Output = (Vec<Row>, u64);
use rusqlite::{params_from_iter, types::Value as SqlValue};
use serde_json::Value;
use srijika_storage::{Fault, Param, Result, Row};
mod access;
mod decode;
mod encode;
mod errors;
mod translate;
pub(crate) use access::restrict;
pub(crate) use errors::classify;
const LOCK: &str = "SELECT pg_advisory_xact_lock(hashtext('srijika.backend.modules'))";
pub(crate) fn run(store: &Store, sql: &str, params: &[Param], read: bool) -> Result<Output> {
    if !read && sql == LOCK && params.is_empty() {
        return Ok((Vec::new(), 0));
    }
    let sql = translate::adapt(sql)?;
    let mut stmt = store.db.prepare(&sql).map_err(classify)?;
    let values = encode::bind(params)?;
    if read {
        return Ok((decode::rows(store, &mut stmt, values, &sql)?, 0));
    }
    let changed = stmt.execute(params_from_iter(values)).map_err(classify)?;
    Ok((Vec::new(), changed as u64))
}
