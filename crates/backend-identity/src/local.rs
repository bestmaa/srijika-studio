use crate::{Installation, Outcome, User, guard, routes, transaction};
use srijika_operations::{Request, Result};
use srijika_storage::Database;
use std::{path::PathBuf, sync::Arc};
mod lookup;
mod module;
#[derive(Clone)]
pub struct Local<D> {
    db: D,
    origin: String,
    settings: Arc<Settings>,
}
mod config;
pub(crate) use config::Settings;
impl<D: Database> Local<D> {
    pub fn new(db: D, origin: String, admin: Option<PathBuf>, local_http: bool) -> Self {
        let installation = Installation(admin);
        let settings = Arc::new(Settings {
            installation,
            local_http,
        });
        Self {
            db,
            origin,
            settings,
        }
    }
}
