use crate::{Bindings, Reply, Request, Result, routes, transaction};
use srijika_storage::Database;
use std::sync::Arc;
mod capabilities;
mod registration;
pub struct Service<D, B> {
    db: D,
    bindings: Arc<B>,
    routes: Vec<routes::Endpoint>,
}
impl<D: Database, B: Bindings> Service<D, B> {
    pub fn new(db: D, bindings: B, resources: &str) -> Result<Self> {
        Ok(Self {
            db,
            bindings: Arc::new(bindings),
            routes: routes::compile(resources)?,
        })
    }
    pub async fn dispatch(&self, request: Request) -> Reply {
        self.run(request.for_api()).await.unwrap_or_else(Into::into)
    }
    async fn run(&self, request: Request) -> Result<Reply> {
        let actor = self.authenticate(&request).await?;
        let job = routes::select(&self.routes, request, actor)?;
        let scope = job.authorize(self.bindings.as_ref())?;
        transaction::run(&self.db, self.bindings.clone(), job, scope).await
    }
}
