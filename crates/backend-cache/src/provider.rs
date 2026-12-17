/// The provider stores already projected data. It never receives credentials or access rules.
#[derive(Clone)]
pub struct Entry {
    pub key: String,
    pub tag: String,
    pub expires_ms: u64,
    pub body: Vec<u8>,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Unavailable;
impl std::fmt::Display for Unavailable {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Cache unavailable.")
    }
}
impl std::error::Error for Unavailable {}

/// Bind trusted storage or authenticate cached values before returning them.
/// A tag covers all actors, routes and projections for the same tenant and record.
/// Keep calls bounded and never call back into the cache while handling a request.
pub trait Provider: Send + Sync {
    fn read(&self, key: &str, now_ms: u64) -> Result<Option<Entry>, Unavailable>;
    fn write(&self, entry: Entry) -> Result<(), Unavailable>;
    fn invalidate(&self, tag: &str) -> Result<(), Unavailable>;
}
