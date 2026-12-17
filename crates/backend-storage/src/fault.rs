pub type Result<T> = std::result::Result<T, Fault>;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Fault {
    Invalid,
    Unique,
    ForeignKey,
    Check,
    Busy,
    Timeout,
    Closed,
    Database,
    Unavailable,
    Cancelled,
    Missing,
    Denied,
    Drift,
    Configuration,
}
