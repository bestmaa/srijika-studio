use super::{Database, Local};
use crate::Installation;
use std::sync::Arc;
#[derive(Clone)]
pub(crate) struct Settings {
    pub installation: Installation,
    pub local_http: bool,
    pub routes: Vec<String>,
}
impl<D: Database> Local<D> {
    pub fn with_routes(mut self, codes: Vec<String>) -> Self {
        Arc::make_mut(&mut self.settings).routes = codes;
        self
    }
}
