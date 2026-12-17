use srijika_gateways::Bound;
use srijika_operations::{Error, Result};
pub async fn price(worker: Bound<'_>, grams: i32) -> Result<i32> {
    let data = worker
        .call("shipping", serde_json::json!({"grams":grams}))
        .await
        .map_err(|e| Error::new(e.status, "Gateway call failed."))?;
    data["cents"]
        .as_u64()
        .and_then(|n| i32::try_from(n).ok())
        .ok_or_else(|| Error::new(502, "Invalid quote."))
}
