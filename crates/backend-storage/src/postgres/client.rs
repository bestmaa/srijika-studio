use super::Postgres;
use crate::{Fault, Result};
use deadpool_postgres::{Client, PoolError};
use tokio::time::timeout;

impl Postgres {
    pub(super) async fn checkout(&self) -> Result<Client> {
        match timeout(self.settings.wait, self.pool.get()).await {
            Ok(Ok(client)) => Ok(client),
            Ok(Err(PoolError::Closed)) => Err(Fault::Closed),
            Ok(Err(_)) => Err(Fault::Unavailable),
            Err(_) => Err(Fault::Busy),
        }
    }
}
