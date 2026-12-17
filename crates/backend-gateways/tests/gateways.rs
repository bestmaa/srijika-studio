use serde_json::{Value, json};
use srijika_gateways::{Client, Error};
mod config;
mod http;
mod native;
fn contract(mode: &str, timeout: u32) -> Value {
    json!({
        "version":1, "gateways":{"shipping":{
            "mode":mode,
            "operations":["orders.quote"],
            "input":{"grams":"integer"},
            "output":{"cents":"integer"},
            "timeoutMs":timeout, "concurrency":1
        }}
    })
}
async fn quote(client: &Client, grams: i64) -> Result<Value, Error> {
    client
        .for_operation("orders.quote")
        .call("shipping", json!({"grams":grams}))
        .await
}
