use super::{Book, Local, Snapshot};
use crate::{Config, Result};
use std::path::Path;

impl<T: serde::Serialize + serde::de::DeserializeOwned + PartialEq> Local<T> {
    pub fn memory(config: Config) -> Result<Self> {
        config.validate()?;
        Ok(Self::create(Book::empty(config), None))
    }
    pub fn open(directory: &Path, config: Config) -> Result<Self> {
        config.validate()?;
        let store = Snapshot::open(directory)?;
        let book = match store.load()? {
            Some(current) => {
                current.validate::<T>(config)?;
                current
            }
            None => {
                let initial = Book::empty(config);
                store
                    .save(&initial)
                    .map_err(|_| crate::Error::Unavailable)?;
                initial
            }
        };
        Ok(Self::create(book, Some(store)))
    }
}
