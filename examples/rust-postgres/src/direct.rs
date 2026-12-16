use crate::App;
use srijika_operations::Error;
use std::io::{self, BufRead, Read};
pub async fn run(service: &App) -> Result<(), &'static str> {
    let mut reader = io::stdin().lock();
    loop {
        let mut frame = Vec::new();
        let n = reader
            .by_ref()
            .take(1_048_578)
            .read_until(b'\n', &mut frame)
            .map_err(|_| "Input failed.")?;
        if n == 0 {
            return Ok(());
        }
        if n > 1_048_577 {
            return Err("Frame too large.");
        }
        let reply = match serde_json::from_slice(&frame) {
            Ok(request) => service.dispatch(request).await,
            Err(_) => Error::new(400, "Invalid JSON.").into(),
        };
        println!(
            "{}",
            serde_json::to_string(&reply).map_err(|_| "Encoding failed.")?
        );
    }
}
