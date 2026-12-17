use super::Fault;
use rusqlite::ffi;
pub(crate) fn classify(error: rusqlite::Error) -> Fault {
    match error.sqlite_error().map(|e| e.extended_code.get()) {
        Some(ffi::SQLITE_CONSTRAINT_PRIMARYKEY | ffi::SQLITE_CONSTRAINT_UNIQUE) => Fault::Unique,
        Some(ffi::SQLITE_CONSTRAINT_FOREIGNKEY) => Fault::ForeignKey,
        Some(ffi::SQLITE_CONSTRAINT_CHECK | ffi::SQLITE_CONSTRAINT_NOTNULL) => Fault::Check,
        Some(ffi::SQLITE_INTERRUPT) => Fault::Timeout,
        Some(ffi::SQLITE_AUTH) => Fault::Denied,
        Some(code) if matches!(code & 255, ffi::SQLITE_BUSY | ffi::SQLITE_LOCKED) => Fault::Busy,
        _ => Fault::Database,
    }
}
