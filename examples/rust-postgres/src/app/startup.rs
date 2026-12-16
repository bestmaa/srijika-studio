use super::{App, Provider, Service, generated};
use crate::readiness::Readiness;
mod managed;
impl App {
    pub fn open(
        root: Option<&str>,
        origin: String,
        health: Readiness,
    ) -> Result<Self, &'static str> {
        let local = root
            .map(|dir| managed::session(&health.db, dir, origin))
            .transpose()?;
        let provider = Provider(local.clone());
        let api = Service::new(health.db.clone(), provider, generated::RESOURCES)
            .and_then(|api| api.with_aliases(generated::ALIASES))
            .map_err(|_| "Check generated resource declarations.")?;
        let local = local.map(|l| l.with_routes(api.codes()));
        Ok(Self { api, local, health })
    }
}
