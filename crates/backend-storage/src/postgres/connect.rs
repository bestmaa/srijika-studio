use super::{Postgres, transport};
use crate::{Fault, Result, Settings};
use deadpool_postgres::{Manager, ManagerConfig, Pool, RecyclingMethod};
use postgres_native_tls::MakeTlsConnector;
impl Postgres {
    pub fn from_env(settings: Settings) -> Result<Self> {
        let url = std::env::var("DATABASE_URL").map_err(|_| Fault::Configuration)?;
        Self::from_url(&url, settings)
    }
    pub fn from_url(url: &str, settings: Settings) -> Result<Self> {
        let config = transport::config(url, settings)?;
        let verifier = native_tls::TlsConnector::new().map_err(|_| Fault::Configuration)?;
        let tls = MakeTlsConnector::new(verifier);
        let clean = ManagerConfig {
            recycling_method: RecyclingMethod::Clean,
        };
        let manager = Manager::from_config(config, tls.clone(), clean);
        let pool = Pool::builder(manager)
            .max_size(settings.max_size)
            .build()
            .map_err(|_| Fault::Configuration)?;
        Ok(Self {
            pool,
            settings,
            tls,
        })
    }
}
