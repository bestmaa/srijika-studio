use super::{App, Local, Postgres, Provider, Service, generated};
use std::{env, fs};
impl App {
    pub fn open(root: Option<&str>, origin: String) -> Result<Self, &'static str> {
        let db = Postgres::from_env(Default::default())
            .map_err(|_| "Check DATABASE_URL and TLS settings.")?;
        let local = if let Some(dir) = root {
            let dir = fs::canonicalize(dir).map_err(|_| "Check the API directory.")?;
            if !dir.is_dir() {
                return Err("Expected the API directory.");
            }
            let origin = env::var("SRIJIKA_ORIGIN").unwrap_or(origin);
            let enabled = env::var("SRIJIKA_ADMIN_ENABLED").as_deref() != Ok("false");
            let http = env::var("SRIJIKA_LOCAL_HTTP").as_deref() == Ok("1");
            Some(Local::new(db.clone(), origin, enabled.then_some(dir), http))
        } else {
            None
        };
        let provider = Provider(local.clone());
        let api = Service::new(db, provider, generated::RESOURCES)
            .and_then(|api| api.with_aliases(generated::ALIASES))
            .map_err(|_| "Check generated resource declarations.")?;
        let local = local.map(|l| l.with_routes(api.codes()));
        Ok(Self { api, local })
    }
}
