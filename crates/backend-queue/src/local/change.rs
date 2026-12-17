use super::{Book, Local};
use crate::{Error, Result};

impl<T> Local<T> {
    pub(super) fn change<R>(
        &self,
        now: u64,
        intake: bool,
        run: impl FnOnce(&mut Book) -> Result<R>,
    ) -> Result<R> {
        if now > crate::config::MAX_TIME {
            return Err(Error::Invalid);
        }
        let mut state = self.state.lock().map_err(|_| Error::Unavailable)?;
        if state.failed {
            return Err(Error::Unavailable);
        }
        if intake && state.draining {
            return Err(Error::Closed);
        }
        let mut next = state.book.clone();
        next.sweep(now);
        let result = run(&mut next)?;
        state.publish(&self.storage, next)?;
        Ok(result)
    }
}
