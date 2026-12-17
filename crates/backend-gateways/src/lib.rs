#![forbid(unsafe_code)]
mod binding;
mod call;
mod client;
mod contract;
mod error;
mod frame;
mod http;
mod native;
mod target;

pub use binding::Binding;
pub use call::Bound;
pub use client::Client;
pub use error::Error;
pub use target::platform;
type Result<T> = std::result::Result<T, Error>;
