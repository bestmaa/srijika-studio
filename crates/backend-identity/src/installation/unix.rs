use rustix::fs::{AtFlags, unlinkat};
use srijika_operations::{Error, Result};
mod directory;
mod file;
const NAME: &str = "owner-setup.txt";
fn denied() -> Error {
    Error::new(403, "Check the installation code.")
}
impl super::Installation {
    pub fn ensure(&self) -> Result<()> {
        let dir = directory::open(self.root()?)?;
        file::create(&dir)?;
        file::read(&dir).map(|_| ())
    }
    pub fn verify(&self, proof: &str) -> Result<()> {
        let dir = directory::open(self.root()?)?;
        let code = file::read(&dir)?;
        crate::secret::same(&code, proof.trim())
            .then_some(())
            .ok_or_else(denied)
    }
    pub fn clear(&self) {
        if let Ok(dir) = self.root().and_then(directory::open) {
            let _ = unlinkat(&dir, NAME, AtFlags::empty());
        }
    }
}
