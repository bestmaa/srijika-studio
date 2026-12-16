use crate::generated;
use srijika_identity::{Local, Outcome};
use srijika_operations::{Request, Service};
use srijika_storage::Postgres;
mod provider;
mod startup;
use provider::Provider;
pub struct App {
    api: Service<Postgres, Provider>,
    local: Option<Local<Postgres>>,
}
impl App {
    pub async fn dispatch(&self, message: Request) -> Outcome {
        if let Some(local) = &self.local
            && (message.path.starts_with("/api/_modules/")
                || message.path.starts_with("/api/_admin/"))
        {
            return local
                .handle(message)
                .await
                .unwrap_or_else(|error| Outcome::new(error.into()));
        }
        Outcome::new(self.api.dispatch(message).await)
    }
}
