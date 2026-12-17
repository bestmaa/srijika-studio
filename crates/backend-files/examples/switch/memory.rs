use srijika_files::{DEFAULT_LIMIT, Metadata, Provider, Result, transfer, validate_key};
use std::io::{Read, Write};
use std::sync::Mutex;
use std::sync::atomic::AtomicBool;
mod objects;

#[derive(Default)]
pub(super) struct Memory(Mutex<objects::Files>);
impl Provider for Memory {
    fn create(&self, key: &str, source: &mut dyn Read, flag: &AtomicBool) -> Result<Metadata> {
        validate_key(key)?;
        let mut data = Vec::new();
        let meta = transfer(source, &mut data, DEFAULT_LIMIT, flag)?;
        self.insert(key, data, flag)?;
        Ok(meta)
    }
    fn read(&self, key: &str, sink: &mut dyn Write, flag: &AtomicBool) -> Result<Metadata> {
        let bytes = self.fetch(key, flag)?;
        transfer(&mut bytes.as_ref(), sink, DEFAULT_LIMIT, flag)
    }
    fn metadata(&self, key: &str, flag: &AtomicBool) -> Result<Metadata> {
        let size = self.fetch(key, flag)?.len() as u64;
        Ok(Metadata { size })
    }
    fn delete(&self, key: &str, flag: &AtomicBool) -> Result<()> {
        self.entries(key, flag)?.remove(key);
        Ok(())
    }
}
