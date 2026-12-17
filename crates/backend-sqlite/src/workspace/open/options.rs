use super::{Connection, Duration, Fault, Result, Settings};
use rusqlite::config::DbConfig;
pub(super) fn limit(settings: Settings) -> Result<Duration> {
    let valid = Duration::from_millis(1)..=Duration::from_secs(86400);
    if !(1..=1024).contains(&settings.max_size)
        || !valid.contains(&settings.timeout)
        || !valid.contains(&settings.wait)
    {
        return Err(Fault::Configuration);
    }
    Ok(settings.timeout.min(Duration::from_secs(5)))
}
pub(super) fn configure(db: &mut Connection, wait: Duration) -> rusqlite::Result<()> {
    db.busy_timeout(wait)?;
    db.set_db_config(DbConfig::SQLITE_DBCONFIG_DQS_DML, false)?;
    db.set_db_config(DbConfig::SQLITE_DBCONFIG_DQS_DDL, false)?;
    db.execute_batch("PRAGMA foreign_keys=ON;PRAGMA trusted_schema=OFF;")
}
