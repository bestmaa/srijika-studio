mod shipping;
use crate::generated::models::r_orders::{Action_cancel, Row};
use srijika_operations::{Call, Error, Result};
use srijika_storage::{Param, Transaction};
pub async fn cancel(
    db: &mut dyn Transaction,
    _call: &Call<'_>,
    row: Row,
    input: Action_cancel,
) -> Result<Row> {
    if row.f_status.as_deref() == Some("cancelled") {
        return Ok(row);
    }
    let id = Param::Uuid(row.f_id);
    db.execute(
        "UPDATE srijika_data.orders SET status='cancelling' WHERE id=$1",
        std::slice::from_ref(&id),
    )
    .await?;
    let cents = shipping::quote(input.f_grams)?;
    let sql = "UPDATE srijika_data.orders SET status='cancelled', shipping_cents=$1, cancel_count=COALESCE(cancel_count,0)+1 WHERE id=$2 RETURNING *";
    let mut rows = db.query(sql, &[Param::Integer(cents), id]).await?;
    let updated = rows.pop().ok_or_else(Error::internal)?;
    serde_json::from_value(serde_json::Value::Object(updated)).map_err(|_| Error::internal())
}
