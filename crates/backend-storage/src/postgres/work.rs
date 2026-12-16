use super::{Postgres, errors::classify, lease::Lease, scope::Scope};
use crate::{Result, Task, Transaction};
use deadpool_postgres::Client;
use tokio::time::Instant;
impl Postgres {
    pub(super) async fn run<T: Send, F>(&self, client: Client, work: F) -> Result<T>
    where
        F: Send + for<'a> FnOnce(&'a mut dyn Transaction) -> Task<'a, T>,
    {
        let until = Instant::now() + self.settings.timeout;
        let mut lease = Lease {
            client: Some(client),
            tls: self.tls.clone(),
        };
        let connection = lease.client.as_mut().expect("active lease");
        let tx = connection.transaction().await.map_err(classify)?;
        let mut scope = Scope::begin(&tx, self.settings.timeout).await?;
        let outcome = work(&mut scope).await;
        let result = scope.outcome(outcome, until);
        if result.is_ok() {
            tx.commit().await.map_err(classify)?;
        } else {
            tx.rollback().await.map_err(classify)?;
        }
        drop(lease.client.take());
        result
    }
}
