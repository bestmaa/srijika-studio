use crate::Error;
use srijika_storage::Fault;
impl From<Fault> for Error {
    fn from(f: Fault) -> Self {
        match f.status() {
            400 => Self::new(400, "Invalid value."),
            403 => Self::denied(),
            404 => Self::new(404, "Record not found."),
            409 => Self::new(409, "The operation conflicts with existing data."),
            503 => Self::new(503, "Service busy."),
            504 => Self::new(504, "Request cancelled."),
            _ => Self::internal(),
        }
    }
}
