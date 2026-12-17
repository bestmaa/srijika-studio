use super::{Call, Result, Row, Transaction};
use crate::execute::{Error, Param};

pub(super) async fn get(
    db: &mut dyn Transaction,
    call: &Call<'_>,
    target: &str,
    params: &[Param],
) -> Result<Row> {
    if call.id.is_none() {
        return Err(Error::new(400, "A record identifier is required."));
    }
    let lock = if call.operation == "read" {
        ""
    } else {
        " FOR UPDATE"
    };
    let sql = format!("SELECT * FROM {target}{lock}");
    db.query(&sql, params)
        .await?
        .into_iter()
        .next()
        .ok_or_else(|| Error::new(404, "Record not found."))
}
