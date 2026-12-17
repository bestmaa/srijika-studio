use crate::Result;
use std::path::{Path, PathBuf};
use tokio::process::Child;
mod frame;
mod path;
mod start;
mod stop;
pub(crate) struct Program {
    root: PathBuf,
    path: PathBuf,
}
pub(crate) struct Worker(Child);

impl Program {
    pub(crate) fn new(root: &Path, file: &str) -> Result<Self> {
        if Path::new(file).is_absolute() {
            return Err(crate::Error::CONFIG);
        }
        if cfg!(windows) && !file.to_ascii_lowercase().ends_with(".exe") {
            return Err(crate::Error::CONFIG);
        }
        let program = Self {
            root: root.into(),
            path: root.join(file),
        };
        program.check()?;
        Ok(program)
    }
}
