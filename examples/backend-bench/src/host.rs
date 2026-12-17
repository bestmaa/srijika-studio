use srijika_gateways::{Binding, Client};
use std::{collections::BTreeMap, env, fs, path::Path, sync::Arc};

pub struct Host {
    pub client: Client,
    pub input: Arc<Vec<u8>>,
}
impl Host {
    pub fn open() -> Option<Self> {
        let contract = fs::read_to_string("srijika.gateways.json").ok()?;
        let port: u16 = env::var("SRIJIKA_QUOTE_PORT").ok()?.parse().ok()?;
        let remote = Binding::Http {
            url: format!("http://127.0.0.1:{port}/quote"),
            headers: BTreeMap::new(),
        };
        let bindings = BTreeMap::from([("shipping".into(), remote)]);
        Some(Self {
            client: Client::new(Path::new("."), &contract, bindings).ok()?,
            input: Arc::new(fs::read("orders.json").ok()?),
        })
    }
}
