use super::{Config, Error, Result};
pub(crate) const MAX_TIME: u64 = 8_640_000_000_000_000;
const DAY: u64 = 86_400_000;

impl Config {
    pub(crate) fn validate(self) -> Result<()> {
        if !(1..=1_000_000).contains(&self.max_attempts)
            || !(1..=1024).contains(&self.concurrency)
            || !(1..=DAY).contains(&self.lease_ms)
            || self.retry_ms > DAY
        {
            return Err(Error::Invalid);
        }
        Ok(())
    }
}
