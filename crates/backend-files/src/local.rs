use crate::{DEFAULT_LIMIT, Error, Result};
use std::path::{Path, PathBuf};

mod access;
mod directory;
mod publish;
mod stage;

/// Keep the absolute root private to this server and off all public routes.
pub struct Local {
    root: PathBuf,
    directory: std::fs::Metadata,
    limit: u64,
    mutation: std::sync::Mutex<()>,
}
impl Local {
    pub fn new(root: &Path) -> Result<Self> {
        Self::with_limit(root, DEFAULT_LIMIT)
    }
    pub fn with_limit(root: &Path, limit: u64) -> Result<Self> {
        let root = root.components().collect::<PathBuf>();
        Ok(Self {
            directory: directory::prepare(&root, limit)?,
            root,
            limit,
            mutation: std::sync::Mutex::new(()),
        })
    }
}
