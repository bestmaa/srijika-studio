use super::Worker;
use crate::{Error, Result};
impl Worker {
    fn terminate(&mut self) {
        #[cfg(unix)]
        if let Some(pid) = self
            .0
            .id()
            .and_then(|n| rustix::process::Pid::from_raw(n as i32))
        {
            let _ = rustix::process::kill_process_group(pid, rustix::process::Signal::KILL);
        }
        let _ = self.0.start_kill();
    }

    pub(crate) async fn stop(&mut self) -> Result<()> {
        self.terminate();
        self.0.wait().await.map_err(|_| Error::FAILED)?;
        Ok(())
    }
}
impl Drop for Worker {
    fn drop(&mut self) {
        self.terminate();
    }
}
