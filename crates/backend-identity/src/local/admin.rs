use super::{Database, Local, Outcome, Request, Result, routes};
use srijika_operations::{Bindings, Error, Reply, Service};
mod denied;
mod graph;
mod view;
impl<D: Database> Local<D> {
    pub async fn admin<B: Bindings>(
        &self,
        request: &Request,
        api: &Service<D, B>,
    ) -> Result<Outcome> {
        let path = routes::path(request);
        let graph = path == "/api/_admin/graph";
        if self.settings.installation.0.is_none()
            || request.method != "GET"
            || (!graph && path != "/api/_admin/capabilities")
        {
            return Err(Error::new(404, "Unknown operation."));
        }
        let actor = api.authenticate(request).await?;
        if !crate::permits(&actor, "admin.access") {
            return Err(denied::denied(graph));
        }
        let body = view::render(api, request, actor, graph).await?;
        Ok(Outcome::new(Reply { status: 200, body }))
    }
}
