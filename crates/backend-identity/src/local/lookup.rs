use super::{Database, Local, Request, Result, User, guard};
use crate::{session, token};
use serde_json::Value;
use srijika_storage::Fault;
mod access;
mod actor;
impl<D: Database> Local<D> {
    pub fn check_origin(&self, req: &Request) -> Result<()> {
        guard::check(req, &self.origin, false)
    }
    pub async fn principal(&self, req: &Request) -> Result<Option<Value>> {
        self.check_origin(req)?;
        if token(req).is_none() {
            return Ok(None);
        }
        let request = access::lookup(req);
        self.db
            .transaction(move |tx| {
                Box::pin(async move {
                    access::resolve(tx, &request)
                        .await
                        .map_err(|_| Fault::Database)
                })
            })
            .await
            .map_err(Into::into)
    }
}
