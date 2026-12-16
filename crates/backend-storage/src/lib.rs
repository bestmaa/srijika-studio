#![forbid(unsafe_code)]
mod contract;
mod fault;
mod history;
pub use history::verify_history;
mod settings;
mod status;
pub use contract::{Database, Param, Row, Task, Transaction};
pub use fault::{Fault, Result};
pub use settings::Settings;

#[cfg(feature = "postgres")]
mod codec;
#[cfg(feature = "postgres")]
mod postgres;
#[cfg(feature = "postgres")]
pub use postgres::Postgres;
