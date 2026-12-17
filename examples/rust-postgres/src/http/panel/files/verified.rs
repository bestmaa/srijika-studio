use super::Bytes;
#[cfg(unix)]
use std::os::unix::fs::MetadataExt;
use std::{fs, io::Read, path::Path};
pub(super) fn read(path: &Path, limit: u64) -> Option<Bytes> {
    let meta = fs::symlink_metadata(path).ok()?;
    if !meta.is_file() || meta.len() == 0 || meta.len() > limit {
        return None;
    }
    let file = fs::File::open(path).ok()?;
    let live = file.metadata().ok()?;
    if !live.is_file() || live.len() != meta.len() {
        return None;
    }
    #[cfg(unix)]
    if (live.dev(), live.ino()) != (meta.dev(), meta.ino()) {
        return None;
    }
    let mut data = String::new();
    file.take(meta.len() + 1).read_to_string(&mut data).ok()?;
    (data.len() as u64 == meta.len()).then(|| Bytes::from(data))
}
