#![forbid(unsafe_code)]
//! Per-process read-through caching for explicitly approved row projections.
//! Share a single cache across all readers and writers of the same origin.
mod access;
mod cache;
mod key;
mod memory;
mod provider;
#[cfg(feature = "sqlite")]
mod sqlite;

pub use access::{Access, Record, Scope};
pub use cache::Cache;
pub use memory::Memory;
pub use provider::{Entry, Provider, Unavailable};
#[cfg(feature = "sqlite")]
pub use sqlite::Sqlite;

pub type Row = serde_json::Map<String, serde_json::Value>;
const CAPACITY: usize = 1024;
const MAX_BYTES: usize = 65_536;
