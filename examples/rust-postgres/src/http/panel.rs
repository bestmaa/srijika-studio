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
        let dir = env::var_os("SRIJIKA_ADMIN_DIST").unwrap_or_default();
        if !managed || !enabled || dir.is_empty() {
            return Ok(None);
        }
        let panel = files::load(dir.as_ref()).ok_or("Check SRIJIKA_ADMIN_DIST and admin.json.")?;
        Ok(Some(Arc::new(panel)))
    }
}
