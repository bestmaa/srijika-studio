use super::{Local, Result};
use crate::{Metadata, Provider, transfer};
use std::io::{Read, Write};
use std::sync::atomic::AtomicBool;
mod key;
mod object;

impl Provider for Local {
    fn create(&self, key: &str, source: &mut dyn Read, cancel: &AtomicBool) -> Result<Metadata> {
        self.put(key, source, cancel)
    }
    fn read(&self, key: &str, sink: &mut dyn Write, cancel: &AtomicBool) -> Result<Metadata> {
        let (mut file, meta) = self.open_file(key, cancel)?;
        let actual = transfer(&mut file, sink, meta.size, cancel)?;
        if actual != meta {
            return Err(crate::Error::FAILED);
        }
        Ok(meta)
    }
    fn metadata(&self, key: &str, cancel: &AtomicBool) -> Result<Metadata> {
        self.open_file(key, cancel).map(|(_, meta)| meta)
    }
    fn delete(&self, key: &str, cancel: &AtomicBool) -> Result<()> {
        self.remove_file(key, cancel)
    }
}
