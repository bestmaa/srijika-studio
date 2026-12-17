use std::io::{Error, ErrorKind};
use std::time::Duration;

pub struct Config {
    pub port: u16,
    pub concurrency: usize,
    pub deadline: Duration,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            port: 3000,
            concurrency: 32,
            deadline: Duration::from_secs(5),
        }
    }
}
pub fn invalid() -> Error {
    Error::new(
        ErrorKind::InvalidInput,
        "Expected --port 0..65535, --concurrency 1..1024 or --deadline-ms 1..120000",
    )
}
