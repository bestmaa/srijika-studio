use super::{Client, Entry};
use crate::{Binding, Error, Result, contract::Manifest};
use std::{collections::BTreeMap, path::Path, sync::Arc};

impl Client {
    pub fn new(
        root: &Path,
        contracts: &str,
        mut bindings: BTreeMap<String, Binding>,
    ) -> Result<Self> {
        let root = root.canonicalize().map_err(|_| Error::CONFIG)?;
        let manifest = Manifest::parse(contracts)?;
        if !root.is_dir() || bindings.len() != manifest.gateways.len() {
            return Err(Error::CONFIG);
        }
        let mut entries = BTreeMap::new();
        for (name, spec) in manifest.gateways {
            let binding = bindings.remove(&name).ok_or(Error::CONFIG)?;
            let target = binding.bind(&root, &spec.mode)?;
            entries.insert(name, Entry::new(spec, target));
        }
        Ok(Client {
            entries: Arc::new(entries),
            shutdown: Default::default(),
        })
    }
}
