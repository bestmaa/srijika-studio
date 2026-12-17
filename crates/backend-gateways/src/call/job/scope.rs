use crate::{Error, Result};
use tokio::sync::oneshot;
use tokio::time::{Instant, sleep_until};
use tokio_util::sync::CancellationToken;
pub(super) struct Scope<'a> {
    pub sender: &'a mut oneshot::Sender<Result<Vec<u8>>>,
    pub shutdown: CancellationToken,
    pub deadline: Instant,
}
impl Scope<'_> {
    pub(super) async fn wait(
        &mut self,
        task: impl Future<Output = Result<Vec<u8>>>,
    ) -> Result<Vec<u8>> {
        tokio::select! {
            biased;
            _= self.shutdown.cancelled() => Err(Error::STOPPED),
            _= self.sender.closed() => Err(Error::STOPPED),
            _= sleep_until(self.deadline) => Err(Error::STOPPED),
            result= task => result,
        }
    }
}
