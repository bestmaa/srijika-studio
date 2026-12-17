use crate::limits::{Config, invalid};
use std::{io::Result, time::Duration};

pub fn parse(mut args: impl Iterator<Item = String>) -> Result<Config> {
    let mut config = Config::default();
    while let Some(key) = args.next() {
        let value = args
            .next()
            .and_then(|v| v.parse::<u32>().ok())
            .ok_or_else(invalid)?;
        match (key.as_str(), value) {
            ("--port", 0..=65535) => config.port = value as u16,
            ("--concurrency", 1..=1024) => config.concurrency = value as usize,
            ("--deadline-ms", 1..=120000) => config.deadline = Duration::from_millis(value.into()),
            _ => return Err(invalid()),
        }
    }
    Ok(config)
}
