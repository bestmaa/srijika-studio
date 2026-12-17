use super::Job;
use crate::{Bindings, Error, Result, Scope};
impl Job {
    pub(crate) fn authorize(&self, bindings: &impl Bindings) -> Result<Scope> {
        let call = self.call();
        let allow = |path: &str| bindings.allow(call.actor, &call.route.method, path);
        if !allow(&call.route.path) || self.endpoint.alias.as_deref().is_some_and(|p| !allow(p)) {
            return Err(Error::denied());
        }
        bindings.scope(&call)
    }
}
