use super::{Arc, Database, Installation, Local, PathBuf, Settings};
impl<D: Database> Local<D> {
    pub fn new(db: D, origin: String, admin: Option<PathBuf>, local_http: bool) -> Self {
        let installation = Installation(admin);
        let settings = Arc::new(Settings {
            installation,
            local_http,
            routes: Vec::new(),
        });
        Self {
            db,
            origin,
            settings,
        }
    }
}
