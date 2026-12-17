use crate::{Error, Result};
mod limits;
pub(crate) use limits::MAX_TIME;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Config {
    pub max_attempts: u32,
    pub concurrency: usize,
    pub lease_ms: u64,
    pub retry_ms: u64,
}
impl Default for Config {
    fn default() -> Self {
        Self {
            max_attempts: 3,
            concurrency: 1,
            lease_ms: 30_000,
            retry_ms: 1_000,
        }
    }
}
