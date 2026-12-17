#![forbid(unsafe_code)]
mod error;
mod local;
mod provider;
mod stream;

pub use error::Error;
pub use local::Local;
pub use provider::{Metadata, Provider};
pub use stream::{check, transfer};
pub type Result<T> = std::result::Result<T, Error>;
pub const DEFAULT_LIMIT: u64 = 524_288;

pub fn validate_key(key: &str) -> Result<()> {
    let valid = |(i, byte): (usize, u8)| match i {
        8 | 13 | 18 | 23 => byte == b'-',
        _ => byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte),
    };
    (key.len() == 36 && key.bytes().enumerate().all(valid))
        .then_some(())
        .ok_or(Error::INVALID)
}
