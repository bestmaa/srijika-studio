use crate::{Error, Result, http::Endpoint, native::Program, platform};
use std::{collections::BTreeMap, path::Path};

pub enum Binding {
    Native(BTreeMap<String, String>),
    Http {
        url: String,
        headers: BTreeMap<String, String>,
    },
}
pub(crate) enum Destination {
    Native(Program),
    Http(Box<Endpoint>),
}
impl Binding {
    pub(crate) fn bind(self, root: &Path, mode: &str) -> Result<Destination> {
        match (mode, self) {
            ("native", Self::Native(paths)) => {
                let path = paths.get(&platform()).ok_or(Error::CONFIG)?;
                Ok(Destination::Native(Program::new(root, path)?))
            }
            ("http", Self::Http { url, headers }) => {
                let endpoint = Endpoint::new(&url, headers)?;
                Ok(Destination::Http(Box::new(endpoint)))
            }
            _ => Err(Error::CONFIG),
        }
    }
}
