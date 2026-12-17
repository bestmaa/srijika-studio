use super::{Database, Local, Outcome, Request, Result, guard, routes, transaction};
impl<D: Database> Local<D> {
    pub async fn handle(&self, mut request: Request) -> Result<Outcome> {
        guard::check(&request, &self.origin, true)?;
        if request.method == "GET" {
            let query = request.params().map(|(k, v)| (k, v.into())).collect();
            request.body = serde_json::Value::Object(query);
        }
        let setup =
            routes::path(&request) == "/api/_modules/auth/bootstrap" && request.method == "POST";
        let result = transaction::module(&self.db, self.settings.clone(), request).await?;
        if setup && result.reply.status == 200 {
            self.settings.installation.clear()
        }
        Ok(result)
    }
}
