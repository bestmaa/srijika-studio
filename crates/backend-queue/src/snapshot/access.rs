use super::{File, OpenOptions, Path};
use std::io;
mod root;

pub(super) fn lock(root: &Path) -> io::Result<File> {
    root::prepare(root)?;
    let path = root.join("owner.lock");
    if let Some(stat) = metadata(&path)? {
        verify(&stat)?;
    }
    let file = private()
        .read(true)
        .create(true)
        .truncate(false)
        .open(path)?;
    verify(&file.metadata()?)?;
    Ok(file)
}
pub(super) fn private() -> OpenOptions {
    let mut options = OpenOptions::new();
    options.write(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options
}
mod file;
pub(super) use file::{metadata, verify};
