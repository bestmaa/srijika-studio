use crate::{Provider, key::Key};
use std::sync::{Arc, Mutex};
mod mutation;
mod read;
mod ticket;
mod version;

use self::{ticket::Ticket, version::Version};

struct Backend {
    provider: Box<dyn Provider>,
    version: Mutex<Version>,
}

#[derive(Clone, Default)]
pub struct Cache(Option<Arc<Backend>>);

impl Cache {
    pub fn disabled() -> Self {
        Self::default()
    }

    pub fn new(provider: impl Provider + 'static) -> Self {
        Self(Some(Arc::new(Backend {
            provider: Box::new(provider),
            version: Mutex::new(Version::fresh()),
        })))
    }

    fn binding(&self) -> Option<(&Backend, std::sync::MutexGuard<'_, Version>)> {
        let backend = self.0.as_deref()?;
        Some((backend, backend.version.lock().ok()?))
    }
}
