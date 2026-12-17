use super::{Contract, Manifest};
use crate::{Error, Result};
mod names;

impl Manifest {
    pub fn parse(text: &str) -> Result<Self> {
        if text.len() > 262_144 {
            return Err(Error::CONFIG);
        }
        let spec: Self = serde_json::from_str(text).map_err(|_| Error::CONFIG)?;
        let mut entries = spec.gateways.iter();
        let valid = entries.all(|(k, g)| names::name(k) && g.valid());
        if spec.version != 1 || spec.gateways.len() > 64 || !valid {
            return Err(Error::CONFIG);
        }
        Ok(spec)
    }
}

impl Contract {
    fn valid(&self) -> bool {
        (1..=30000).contains(&self.timeout_ms)
            && (1..=16).contains(&self.concurrency)
            && self.operations.len() <= 128
            && self.operations.iter().all(|op| names::custom(op))
            && names::shape(&self.input)
            && names::shape(&self.output)
    }
}
