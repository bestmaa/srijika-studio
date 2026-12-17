use srijika_gateways::{Binding, platform};
use srijika_operations::Request;
use std::{collections::BTreeMap, env};
pub fn endpoints() -> BTreeMap<String, Binding> {
    let path = format!("bin/shipping{}", env::consts::EXE_SUFFIX);
    let endpoint = match env::var("SHIPPING_URL") {
        Ok(url) if !url.is_empty() => Binding::Http {
            url,
            headers: BTreeMap::new(),
        },
        _ => Binding::Native(BTreeMap::from([(platform(), path)])),
    };
    BTreeMap::from([("shipping".to_owned(), endpoint)])
}
pub fn request() -> Result<Request, &'static str> {
    let grams = env::var("GRAMS")
        .ok()
        .and_then(|s| s.parse::<i32>().ok())
        .ok_or("Check GRAMS.")?;
    let id = env::var("ORDER_ID").map_err(|_| "Check ORDER_ID.")?;
    Ok(Request {
        method: "POST".into(),
        path: format!("/api/orders/{id}/quote"),
        body: serde_json::json!({"grams":grams}),
        headers: BTreeMap::new(),
    })
}
