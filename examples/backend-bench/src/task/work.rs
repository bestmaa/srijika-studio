use super::{Task, queue};
use serde_json::json;

pub(super) async fn one(task: Task, n: usize) -> Option<i64> {
    match task {
        Task::Json(bytes) => transform(&bytes),
        Task::Queue(jobs) => queue::deliver(&jobs, n),
        Task::Gateway(client) => {
            let quote = client.for_operation("orders.quote");
            let input = json!({"grams":100+n%250});
            quote.call("shipping", input).await.ok()?["cents"].as_i64()
        }
    }
}

fn transform(bytes: &[u8]) -> Option<i64> {
    let mut orders: Vec<[u32; 3]> = serde_json::from_slice(bytes).ok()?;
    for [_, units, cents] in &mut orders {
        let subtotal = *units * *cents;
        *units = subtotal;
        *cents = (subtotal * 7 + 50) / 100;
    }
    let body = serde_json::to_vec(&orders).ok()?;
    let hash = body
        .iter()
        .fold(0u32, |h, b| h.wrapping_mul(31).wrapping_add(*b as u32));
    Some(i64::from(hash))
}
