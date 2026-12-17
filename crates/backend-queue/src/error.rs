use std::fmt::{Display, Formatter};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Error {
    Invalid,
    Missing,
    Conflict,
    Stale,
    Closed,
    Full,
    Unavailable,
}
impl Display for Error {
    fn fmt(&self, f: &mut Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::Invalid => "Invalid job or queue settings.",
            Self::Missing => "Job not found.",
            Self::Conflict => "Job ID already assigned to different content.",
            Self::Stale => "Delivery lease no longer valid.",
            Self::Closed => "Queue is draining.",
            Self::Full => "Local queue capacity reached.",
            Self::Unavailable => "Queue unavailable.",
        })
    }
}
impl std::error::Error for Error {}
