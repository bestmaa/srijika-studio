use super::{Fault, Instant, Result, Scope, Task, Transaction, Worker, timeout};

impl Worker {
    pub(crate) async fn transaction<T: Send, F>(&self, work: F) -> Result<T>
    where
        F: Send + for<'a> FnOnce(&'a mut dyn Transaction) -> Task<'a, T>,
    {
        let _permit = timeout(self.settings.wait, self.gate.acquire())
            .await
            .map_err(|_| Fault::Busy)?
            .map_err(|_| Fault::Closed)?;
        let deadline = Instant::now() + self.settings.timeout;
        // Drop queues the rollback before releasing the permit to the next writer.
        let mut scope = Scope::new(self);
        let result = timeout(self.settings.timeout, async {
            self.request(move |store| store.begin(deadline)).await?;
            work(&mut scope).await
        })
        .await
        .map_err(|_| Fault::Timeout)??;
        if let Some(fault) = scope.fault {
            return Err(fault);
        }
        self.request(move |store| store.commit(deadline)).await?;
        scope.active = false;
        Ok(result)
    }
}
