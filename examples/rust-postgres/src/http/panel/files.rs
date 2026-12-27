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
    let html = read("index.html", LIMIT)?;
    let markup = std::str::from_utf8(&html).ok()?;
    let panels = if markup.contains(r#"data-panels="split""#) {
        Some((read("graph.js", LIMIT)?, read("team.js", LIMIT)?))
    } else {
        None
    };
    Some(Panel {
        mount: config::mount(&config)?,
        config,
        html,
        panels,
        script: read("admin.js", LIMIT)?,
        style: read("admin.css", LIMIT)?,
    })
}
