#![forbid(unsafe_code)]
mod batch;
mod host;
mod measure;
mod task;
use host::Host;
use std::io::{self, BufRead};

#[tokio::main]
async fn main() -> Result<(), &'static str> {
    let host = Host::open().ok_or("Check benchmark files and quote port.")?;
    println!("{{\"ready\":true}}");
    for line in io::stdin().lock().lines() {
        let input = line.map_err(|_| "Input failed.")?;
        let spec = batch::parse(&input).ok_or("Invalid batch.")?;
        let reply = measure::run(&host, spec).await.ok_or("Batch failed.")?;
        println!("{reply}");
    }
    host.client.close().await;
    Ok(())
}
