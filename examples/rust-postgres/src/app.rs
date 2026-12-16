use crate::generated;
use srijika_identity::{Local, Outcome};
use srijika_operations::{Request, Service};
use srijika_storage::Postgres;
mod provider;
mod startup;
use provider::Provider;
pub struct App {
    api: Service<Postgres, Provider>,
    pub(crate) health: crate::readiness::Readiness,
    local: Option<Local<Postgres>>,
}
impl App {
    pub async fn dispatch(&self, message: Request) -> Outcome {
        let Some(local) = &self.local else {
            return Outcome::new(self.api.dispatch(message).await);
        };
        let result = if message.path.starts_with("/api/_admin/") {
            local.admin(&message, &self.api).await
        } else if message.path.starts_with("/api/_modules/") {
            local.handle(message).await
        } else {
            return Outcome::new(self.api.dispatch(message).await);
        };
        result.unwrap_or_else(|error| Outcome::new(error.into()))
    }
}
