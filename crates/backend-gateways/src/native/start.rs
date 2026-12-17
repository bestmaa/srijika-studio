use super::{Program, Worker};
use crate::{Error, Result};
use std::process::Stdio;
use tokio::process::Command;
impl Program {
    pub(crate) fn start(&self) -> Result<Worker> {
        self.check().map_err(|_| Error::FAILED)?;
        let mut cmd = Command::new(&self.path);
        cmd.current_dir(&self.root)
            .env_clear()
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true);
        #[cfg(unix)]
        cmd.process_group(0);
        #[cfg(windows)]
        if let Some(system) = std::env::var_os("SystemRoot") {
            cmd.env("SystemRoot", system);
        }
        cmd.spawn().map(Worker).map_err(|_| Error::FAILED)
    }
}
