use crate::{Host, batch::Batch, task::Task};
use serde_json::{Value, json};
use std::time::Instant;

pub async fn run(host: &Host, batch: Batch) -> Option<Value> {
    let task = Task::new(host, &batch)?;
    let mut results = Vec::with_capacity(batch.count);
    let mut samples = Vec::with_capacity(batch.count);
    let start = Instant::now();
    for i in (0..batch.count).step_by(batch.concurrency) {
        let wave = Instant::now();
        let mut calls = Vec::with_capacity(batch.concurrency);
        for n in i..(i + batch.concurrency).min(batch.count) {
            calls.push(tokio::spawn(task.clone().measure(n, wave)));
        }
        for call in calls {
            let (result, elapsed) = call.await.ok()?;
            results.push(result);
            samples.push(elapsed);
        }
    }
    let elapsed = start.elapsed().as_nanos();
    let errors = results.iter().filter(|v| **v < 0).count();
    Some(json!({"elapsedNs":elapsed, "samplesNs":samples,"results":results,"errors":errors}))
}
