use super::{AtomicBool, Memory, Result, validate_key};
use srijika_files::{Error, check};
use std::collections::hash_map::Entry;
use std::sync::{Arc, MutexGuard};
pub(super) type Files = std::collections::HashMap<String, Arc<[u8]>>;

impl Memory {
    pub(super) fn entries(&self, key: &str, flag: &AtomicBool) -> Result<MutexGuard<'_, Files>> {
        validate_key(key)?;
        let entries = self.0.lock().map_err(|_| Error::FAILED)?;
        check(flag)?;
        Ok(entries)
    }
    pub(super) fn fetch(&self, key: &str, flag: &AtomicBool) -> Result<Arc<[u8]>> {
        self.entries(key, flag)?
            .get(key)
            .cloned()
            .ok_or(Error::MISSING)
    }
    pub(super) fn insert(&self, key: &str, data: Vec<u8>, flag: &AtomicBool) -> Result<()> {
        let mut entries = self.entries(key, flag)?;
        let Entry::Vacant(slot) = entries.entry(key.into()) else {
            return Err(Error::EXISTS);
        };
        slot.insert(data.into());
        Ok(())
    }
}
