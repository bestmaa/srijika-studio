use crate::{Config, State};
use serde::{Deserialize, Serialize};
mod checks;
mod claim;
mod enqueue;
mod entry;
mod phase;
mod settle;
mod validate;
use phase::Phase;
pub(crate) use validate::{Payload, encode};

#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Book {
    version: u8,
    config: Config,
    jobs: Vec<Entry>,
}
#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Entry {
    id: String,
    payload: serde_json::Value,
    deadline: u64,
    attempts: u32,
    phase: Phase,
}
const CAPACITY: usize = 1024;
