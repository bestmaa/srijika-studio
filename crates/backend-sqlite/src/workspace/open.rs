use super::{
    Connection, Duration, Fault, Lease, Path, Result, Settings, Store, directory, files, history,
    sqlite,
};
use rusqlite::OpenFlags;
mod options;
pub(crate) fn connect(root: &Path, settings: Settings) -> Result<Store> {
    let wait = options::limit(settings)?;
    let dir = root.join(".srijika");
    directory(&dir)?;
    let local = dir.join("local-db");
    directory(&local)?;
    let lease = Lease::take(local.join("owner.lock"))?;
    if !sqlite(root)? {
        return Err(Fault::Configuration);
    }
    let path = files::location(&local)?;
    let flags = OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NOFOLLOW;
    let mut db = Connection::open_with_flags(path, flags).map_err(|_| Fault::Unavailable)?;
    options::configure(&mut db, wait).map_err(|_| Fault::Unavailable)?;
    let schema = history::check(&db, root).map_err(|_| Fault::Drift)?;
    crate::sql::restrict(&mut db).map_err(|_| Fault::Unavailable)?;
    Ok(Store {
        db,
        schema,
        _lease: lease,
    })
}
