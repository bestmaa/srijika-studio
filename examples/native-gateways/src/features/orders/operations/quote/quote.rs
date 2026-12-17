use crate::generated::models::r_orders::{Action_quote, Row};
use srijika_gateways::Bound;
use srijika_operations::{Call, Result};
use srijika_storage::{Param, Transaction};
mod shipping;
pub async fn quote(
    db: &mut dyn Transaction,
    _: &Call<'_>,
    mut row: Row,
    input: Action_quote,
    worker: Bound<'_>,
) -> Result<Row> {
    let id = Param::Uuid(row.f_id.clone());
    db.execute(
        "UPDATE srijika_data.orders SET shipping_cents=NULL WHERE id=$1",
        std::slice::from_ref(&id),
    )
    .await?;
    let cents = shipping::price(worker, input.f_grams).await?;
    db.execute(
        "UPDATE srijika_data.orders SET shipping_cents=$1 WHERE id=$2",
        &[Param::Integer(cents), id],
    )
    .await?;
    row.f_shipping_cents = Some(cents);
    Ok(row)
}
