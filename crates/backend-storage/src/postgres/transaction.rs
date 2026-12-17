use super::Postgres;
use crate::{Database, Fault, Result, Task, Transaction};
impl Database for Postgres {
    async fn transaction<T: Send, F>(&self, work: F) -> Result<T>
    where
        F: Send + for<'a> FnOnce(&'a mut dyn Transaction) -> Task<'a, T>,
    {
        let client = self.checkout().await?;
        tokio::time::timeout(self.settings.timeout, self.run(client, work))
            .await
            .map_err(|_| Fault::Timeout)?
    }
    fn close(&self) {
        self.pool.close();
    }
}
