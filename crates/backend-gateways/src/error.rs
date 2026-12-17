use std::fmt::{Display, Formatter};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Error {
    pub status: u16,
}
impl Error {
    pub(crate) const CONFIG: Self = Self { status: 500 };
    pub(crate) const INVALID: Self = Self { status: 400 };
    pub(crate) const DENIED: Self = Self { status: 403 };
    pub(crate) const FAILED: Self = Self { status: 502 };
    pub(crate) const BUSY: Self = Self { status: 503 };
    pub(crate) const STOPPED: Self = Self { status: 504 };
}
impl Display for Error {
    fn fmt(&self, f: &mut Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self.status {
            400 => "Invalid gateway input.",
            403 => "Gateway unavailable to this operation.",
            502 => "Gateway call failed.",
            503 => "Gateway busy or closed.",
            504 => "Gateway call stopped.",
            _ => "Invalid gateway configuration.",
        })
    }
}
impl std::error::Error for Error {}
