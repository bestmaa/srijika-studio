use std::fmt::{Display, Formatter};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Error {
    pub status: u16,
}
impl Error {
    pub const INVALID: Self = Self { status: 400 };
    pub const MISSING: Self = Self { status: 404 };
    pub const EXISTS: Self = Self { status: 409 };
    pub const SIZE: Self = Self { status: 413 };
    pub const CANCELLED: Self = Self { status: 499 };
    pub const FAILED: Self = Self { status: 503 };
}
impl Display for Error {
    fn fmt(&self, f: &mut Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self.status {
            400 => "Invalid file key.",
            404 => "File not found.",
            409 => "File already exists.",
            413 => "Invalid file size.",
            499 => "File transfer cancelled.",
            _ => "File storage unavailable.",
        })
    }
}
impl std::error::Error for Error {}
