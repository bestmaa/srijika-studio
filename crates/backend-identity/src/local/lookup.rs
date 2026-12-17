use super::{Database, Local, Request, Result, User, guard};
use crate::{session, token};
use srijika_storage::Fault;
impl<D: Database> Local<D> {
    pub async fn actor(&self, req: &Request) -> Result<Option<User>> {
        guard::check(req, &self.origin, false)?;
        if token(req).is_none() {
            return Ok(None);
        }
        let cookie = req.headers["cookie"].clone();
        let request = Request {
            method: "GET".into(),
            path: String::new(),
            headers: [("cookie".into(), cookie)].into(),
            body: serde_json::Value::Null,
        };
        Ok(self
            .db
            .transaction(move |tx| {
                Box::pin(async move {
                    session::current(tx, &request)
                        .await
                        .map_err(|_| Fault::Database)
                })
            })
            .await?)
    }
}
