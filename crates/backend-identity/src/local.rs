use crate::{Installation, Outcome, User, guard, routes, transaction};
use srijika_operations::{Request, Result};
use srijika_storage::Database;
use std::{path::PathBuf, sync::Arc};
mod admin;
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
mod setup;
