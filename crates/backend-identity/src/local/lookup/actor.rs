use super::{Database, Local, Request, Result, User};
impl<D: Database> Local<D> {
    pub async fn actor(&self, req: &Request) -> Result<Option<User>> {
        let Some(actor) = self.principal(req).await? else {
            return Ok(None);
        };
        serde_json::from_value(actor)
            .map(Some)
            .map_err(|_| srijika_operations::Error::internal())
    }
}
