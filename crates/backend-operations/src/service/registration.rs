use super::{Bindings, Request, Result, Service, routes};
impl<D, B: Bindings> Service<D, B> {
    pub async fn authenticate(&self, request: &Request) -> Result<serde_json::Value> {
        self.bindings.authenticate(request).await
    }
}
impl<D, B> Service<D, B> {
    pub fn with_aliases(mut self, raw: &str) -> Result<Self> {
        routes::register(&mut self.routes, raw)?;
        Ok(self)
    }
    pub fn codes(&self) -> Vec<String> {
        let mut codes: Vec<_> = self
            .routes
            .iter()
            .map(|r| format!("{} {}", r.method(), r.path()))
            .collect();
        codes.sort();
        codes
    }
}
