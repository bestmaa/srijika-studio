use srijika_operations::{Error, Result};
use std::path::PathBuf;
#[cfg(unix)]
mod unix;
#[derive(Clone)]
pub(crate) struct Installation(pub(crate) Option<PathBuf>);
impl Installation {
    fn root(&self) -> Result<&std::path::Path> {
        self.0
            .as_deref()
            .ok_or_else(|| Error::new(404, "Invalid request."))
    }
}
#[cfg(not(unix))]
impl Installation {
    pub fn ensure(&self) -> Result<()> {
        self.root()?;
        Err(Error::new(503, "Use a Unix host for local setup."))
    }
    pub fn verify(&self, _proof: &str) -> Result<()> {
        self.ensure()
    }
    pub fn clear(&self) {}
}

#[cfg(all(test, unix))]
mod tests;
