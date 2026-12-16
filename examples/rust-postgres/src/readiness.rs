use srijika_storage::Postgres;
use std::{env, path::Path, time::Duration};
mod history;
mod ping;
const FAILED: &str = "Check SRIJIKA_HISTORY_FILE and migration history.";
pub(crate) struct Readiness {
    pub db: Postgres,
    expected: Option<Vec<(String, String)>>,
}
impl Readiness {
    pub async fn open() -> Result<Self, &'static str> {
        let expected = env::var_os("SRIJIKA_HISTORY_FILE")
            .map(|path| history::load(Path::new(&path)).ok_or(FAILED))
            .transpose()?;
        let db = Postgres::from_env(Default::default())
            .map_err(|_| "Check DATABASE_URL and TLS settings.")?;
        let health = Self { db, expected };
        if health.expected.is_some() && !health.check().await {
            return Err(FAILED);
        }
        Ok(health)
    }
    pub async fn check(&self) -> bool {
        tokio::time::timeout(Duration::from_secs(3), ping::verify(self))
            .await
            .unwrap_or(false)
    }
}
