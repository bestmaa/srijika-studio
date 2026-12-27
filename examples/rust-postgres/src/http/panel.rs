use super::{Arc, Request, Response};
use axum::body::Bytes;
use std::{env, path::Path};
mod config;
mod files;
mod response;
mod route;
#[cfg(test)]
mod tests;
pub(crate) struct Panel {
    mount: String,
    config: Bytes,
    html: Bytes,
    script: Bytes,
    style: Bytes,
    panels: Option<(Bytes, Bytes)>,
}
impl Panel {
    pub(crate) fn configured(managed: bool) -> Result<Option<Arc<Self>>, &'static str> {
        let enabled = env::var("SRIJIKA_ADMIN_ENABLED").as_deref() != Ok("false");
        let directory = env::var_os("SRIJIKA_ADMIN_DIST").unwrap_or_default();
        if !managed || !enabled || directory.is_empty() {
            return Ok(None);
        }
        files::load(Path::new(&directory))
            .map(|panel| Some(Arc::new(panel)))
            .ok_or("Check SRIJIKA_ADMIN_DIST and admin.json.")
    }
}
