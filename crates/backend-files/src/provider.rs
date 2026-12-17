use crate::Result;
use std::io::{Read, Write};
use std::sync::atomic::AtomicBool;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Metadata {
    pub size: u64,
}

/// Implementations publish complete objects once. Set cancellation to true to stop I/O.
/// Resolve public references and authorize the operation before calling this interface.
pub trait Provider: Send + Sync {
    /// Publish only after EOF. An existing object must survive a conflicting write.
    fn create(&self, key: &str, source: &mut dyn Read, cancel: &AtomicBool) -> Result<Metadata>;
    /// Discard any partial output when a transfer fails or is cancelled.
    fn read(&self, key: &str, sink: &mut dyn Write, cancel: &AtomicBool) -> Result<Metadata>;
    fn metadata(&self, key: &str, cancel: &AtomicBool) -> Result<Metadata>;
    /// Deleting an absent object succeeds.
    fn delete(&self, key: &str, cancel: &AtomicBool) -> Result<()>;
}
