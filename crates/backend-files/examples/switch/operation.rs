use super::{OBJECT, RUNNING};
use srijika_files::{Error, Metadata, Provider, Result};
use std::sync::atomic::AtomicBool;
mod content;
pub(super) use content::reader;

pub(super) fn upload(
    store: &dyn Provider,
    cancel: &AtomicBool,
    commit: impl FnOnce(Metadata) -> Result<()>,
) -> Result<()> {
    let meta = store.create(OBJECT, &mut "Order ready".as_bytes(), cancel)?;
    if let Err(failure) = commit(meta) {
        store.delete(OBJECT, &RUNNING)?;
        return Err(failure);
    }
    Ok(())
}
pub(super) fn migrate(source: &dyn Provider, destination: &dyn Provider) -> Result<()> {
    let mut bytes = Vec::new();
    let meta = source.read(OBJECT, &mut bytes, &RUNNING)?;
    let copied = destination.create(OBJECT, &mut bytes.as_slice(), &RUNNING)?;
    if copied != meta {
        destination.delete(OBJECT, &RUNNING)?;
        return Err(Error::FAILED);
    }
    Ok(())
}
