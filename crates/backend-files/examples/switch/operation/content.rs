use crate::{OBJECT, PUBLIC_ID, RUNNING};
use srijika_files::{Error, Provider, Result};

pub(crate) fn reader(store: &dyn Provider) -> impl Fn(&str, bool) -> Result<Vec<u8>> {
    move |id, allowed| download(store, id, allowed)
}
fn download(store: &dyn Provider, public_id: &str, can_read: bool) -> Result<Vec<u8>> {
    if !can_read {
        return Err(Error { status: 403 });
    }
    if public_id != PUBLIC_ID {
        return Err(Error::MISSING);
    }
    let mut bytes = Vec::new();
    let expected = store.metadata(OBJECT, &RUNNING)?;
    if store.read(OBJECT, &mut bytes, &RUNNING)? != expected {
        return Err(Error::FAILED);
    }
    Ok(bytes)
}
