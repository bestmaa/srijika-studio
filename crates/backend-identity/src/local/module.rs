use super::{Database, Local, Outcome, Request, Result, guard, routes, transaction};
use serde_json::json;
use srijika_operations::{Error, Reply};
impl<D: Database> Local<D> {
    pub async fn handle(&self, request: Request) -> Result<Outcome> {
        let path = routes::path(&request);
        if path == "/api/_admin/capabilities" && request.method == "GET" {
            if self.settings.installation.0.is_none() {
                return Err(Error::new(404, "Unknown operation."));
            }
            if !self.actor(&request).await?.is_some_and(|u| u.owner) {
                return Err(Error::new(403, "Administration access required."));
            }
            let body = json!({"resources":{},"canManage":false,"canExplore":false});
            return Ok(Outcome::new(Reply { status: 200, body }));
        }
        guard::check(&request, &self.origin, true)?;
        let setup = path == "/api/_modules/auth/bootstrap" && request.method == "POST";
        let result = transaction::module(&self.db, self.settings.clone(), request).await?;
        if setup && result.reply.status == 200 {
            self.settings.installation.clear()
        }
        Ok(result)
    }
}
