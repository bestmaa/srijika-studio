#![forbid(unsafe_code)]
mod bindings;
mod contract;
mod error;
mod execute;
mod headers;
mod input;
mod reply;
mod request;
mod routes;
mod service;
mod transaction;
pub use bindings::{Bindings, Call};
pub use contract::{Field, Resource, Route};
pub use error::{Error, Result};
pub use request::{Reply, Request};
pub use service::Service;

use srijika_storage::Row;
#[derive(Default)]
pub struct Scope {
    pub filter: Row,
    pub readable: Option<Vec<String>>,
    pub writable: Option<Vec<String>>,
}
