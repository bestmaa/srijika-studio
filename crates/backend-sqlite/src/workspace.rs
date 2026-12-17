use rusqlite::Connection;
use srijika_storage::{Fault, Result, Settings};
use std::{
    fs,
    path::{Path, PathBuf},
    time::{Duration, Instant},
};
mod config;
mod files;
mod history;
mod lease;
mod open;
mod schema;
mod transaction;
pub(crate) use config::{root_path, sqlite};
use files::{directory, text};
use lease::Lease;
pub(crate) use open::connect;
use schema::Schema;

pub(crate) struct Store {
    pub(crate) db: Connection,
    pub(crate) schema: Schema,
    _lease: Lease,
}
