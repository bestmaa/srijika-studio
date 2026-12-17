use super::scope::Scope;
use crate::{Error, Result, binding::Destination};
use tokio::time::Instant;

impl Scope<'_> {
    pub(super) async fn exchange(
        &mut self,
        target: &Destination,
        body: Vec<u8>,
    ) -> Result<Vec<u8>> {
        if self.deadline <= Instant::now()
            || self.shutdown.is_cancelled()
            || self.sender.is_closed()
        {
            return Err(Error::STOPPED);
        }
        match target {
            Destination::Http(remote) => self.wait(remote.send(body)).await,
            Destination::Native(program) => {
                let mut worker = program.start()?;
                let response = self.wait(worker.send(body)).await;
                if response.is_err() {
                    worker.stop().await?;
                }
                response
            }
        }
    }
}
