use super::errors::classify;
use crate::{Fault, Result};
use tokio::time::{Duration, Instant};
use tokio_postgres::Transaction;
pub(super) struct Scope<'a, 'c> {
    pub tx: &'a Transaction<'c>,
    pub fault: Option<Fault>,
}
impl<'a, 'c> Scope<'a, 'c> {
    pub async fn begin(tx: &'a Transaction<'c>, timeout: Duration) -> Result<Self> {
        let sql = "SELECT set_config('statement_timeout',$1,true), set_config('idle_in_transaction_session_timeout',$1,true)";
        tx.query_one(sql, &[&timeout.as_millis().to_string()])
            .await
            .map_err(classify)?;
        Ok(Self { tx, fault: None })
    }
    pub fn outcome<T>(self, result: Result<T>, until: Instant) -> Result<T> {
        if Instant::now() >= until {
            return Err(Fault::Timeout);
        }
        if let Some(fault) = self.fault {
            return Err(fault);
        }
        result
    }
}
