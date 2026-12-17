use super::{OBJECT, PUBLIC_ID, RUNNING, operation};
use srijika_files::{Error, Provider, Result};
use std::sync::atomic::{AtomicBool, Ordering};

pub(super) fn verify(get: impl Fn(&str, bool) -> Result<Vec<u8>>) -> Result<()> {
    let view = |allowed| get(PUBLIC_ID, allowed);
    assert_eq!(view(false).unwrap_err().status, 403);
    assert_eq!(view(true)?, b"Order ready");
    assert_eq!(get(OBJECT, true), Err(Error::MISSING));
    Ok(())
}

pub(super) fn rollback(store: &dyn Provider) -> Result<()> {
    let flag = AtomicBool::new(false);
    let failure = operation::upload(store, &flag, |_| {
        flag.store(true, Ordering::Release);
        Err(Error::FAILED)
    });
    assert_eq!(failure, Err(Error::FAILED));
    assert_eq!(store.metadata(OBJECT, &RUNNING), Err(Error::MISSING));
    Ok(())
}
