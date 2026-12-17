use crate::{access::Worker, workspace};
use srijika_storage::{Database, Postgres, Result, Settings, Task, Transaction};
use std::{path::Path, sync::Arc};
mod dispatch;

#[derive(Clone)]
enum Backend {
    SQLite(Arc<Worker>),
    Server(Postgres),
}

#[derive(Clone)]
/// Opens the configured database once. Clones share its lifetime and shutdown.
pub struct Local(Backend);

impl Local {
    /// SQLite requires its CLI migrations to be applied before startup.
    pub fn open(root: &Path, settings: Settings) -> Result<Self> {
        let root = workspace::root_path(root)?;
        let backend = if workspace::sqlite(&root)? {
            let store = workspace::connect(&root, settings)?;
            Backend::SQLite(Arc::new(Worker::start(store, settings)?))
        } else {
            Backend::Server(Postgres::from_env(settings)?)
        };
        Ok(Self(backend))
    }
}
