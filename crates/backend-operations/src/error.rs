mod storage;
pub type Result<T> = std::result::Result<T, Error>;
#[derive(Debug, Clone)]
pub struct Error {
    pub status: u16,
    pub message: String,
}
impl Error {
    pub fn new(status: u16, message: impl Into<String>) -> Self {
        Self {
            status,
            message: message.into(),
        }
    }
    pub fn internal() -> Self {
        Self::new(500, "Operation failed.")
    }
    pub fn invalid() -> Self {
        Self::new(400, "Expected a JSON object.")
    }
    pub fn denied() -> Self {
        Self::new(403, "Operation forbidden.")
    }
}
