use srijika_identity::Local;
use srijika_storage::Postgres;
use std::{env, fs};

pub(super) fn session(
    db: &Postgres,
    root: &str,
    origin: String,
) -> Result<Local<Postgres>, &'static str> {
    let dir = fs::canonicalize(root).map_err(|_| "Check the API directory.")?;
    if !dir.is_dir() {
        return Err("Expected the API directory.");
    }
    let origin = env::var("SRIJIKA_ORIGIN").unwrap_or(origin);
    let enabled = env::var("SRIJIKA_ADMIN_ENABLED").as_deref() != Ok("false");
    let http = env::var("SRIJIKA_LOCAL_HTTP").as_deref() == Ok("1");
    Ok(Local::new(db.clone(), origin, enabled.then_some(dir), http))
}
