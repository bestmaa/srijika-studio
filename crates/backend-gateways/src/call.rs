use crate::{Client, Error, Result, frame};
use serde_json::Value;
use uuid::Uuid;
mod job;

pub struct Bound<'a> {
    pub(crate) client: &'a Client,
    pub(crate) operation: &'a str,
}

impl Bound<'_> {
    pub async fn call(&self, name: &str, input: Value) -> Result<Value> {
        let entry = self.client.entries.get(name).ok_or(Error::DENIED)?;
        if !entry.spec.operations.iter().any(|op| op == self.operation) {
            return Err(Error::DENIED);
        }
        let shutdown = self.client.shutdown.clone();
        if shutdown.is_cancelled() {
            return Err(Error::BUSY);
        }
        let permit = entry.admit()?;
        let id = Uuid::new_v4().to_string();
        let body = frame::encode(&entry.spec, &id, name, input)?;
        let response = job::run(entry.clone(), shutdown, permit, body).await?;
        frame::decode(&entry.spec, &id, &response)
    }
}
