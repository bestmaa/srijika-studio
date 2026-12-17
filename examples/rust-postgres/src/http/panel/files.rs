use super::{Bytes, Panel, Path, config};
use std::path;
mod verified;
const LIMIT: u64 = 1024 * 1024;
pub(super) fn load(dir: &Path) -> Option<Panel> {
    let root = path::absolute(dir).ok()?;
    if !root.is_dir() || root.ancestors().any(Path::is_symlink) {
        return None;
    }
    let read = |name: &str, size| verified::read(&root.join(name), size);
    let config = read("admin.json", 4096)?;
    Some(Panel {
        mount: config::mount(&config)?,
        config,
        html: read("index.html", LIMIT)?,
        script: read("admin.js", LIMIT)?,
        style: read("admin.css", LIMIT)?,
    })
}
