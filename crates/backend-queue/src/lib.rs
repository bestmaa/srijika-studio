#![forbid(unsafe_code)]
mod book;
mod config;
mod contract;
mod error;
mod local;
mod snapshot;
mod worker;
pub use worker::run_one;

pub use config::Config;
pub use contract::{Delivery, Queue, State};
pub use error::Error;
pub use local::Local;
pub type Result<T> = std::result::Result<T, Error>;
