use crate::Fault;
use tokio_postgres::Error;
pub fn classify(error: Error) -> Fault {
    if error.is_closed() {
        return Fault::Unavailable;
    }
    match error.code().map(|code| code.code()) {
        Some("23505") => Fault::Unique,
        Some("23503") => Fault::ForeignKey,
        Some("23514") => Fault::Check,
        Some("23502" | "22P02" | "22003" | "22007" | "22008") => Fault::Invalid,
        Some("57014" | "55P03") => Fault::Timeout,
        Some("53300" | "57P03" | "40001" | "40P01") => Fault::Busy,
        _ => Fault::Database,
    }
}
