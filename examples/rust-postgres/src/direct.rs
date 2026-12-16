use crate::App;
use srijika_identity::Outcome;
use srijika_operations::Error;
mod dispatch;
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
            Err(_) => Outcome::new(Error::new(400, "Invalid JSON.").into()),
        };
        println!("{}", dispatch::encode(reply)?);
    }
}
