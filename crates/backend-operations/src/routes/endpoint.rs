use super::Endpoint;
impl Endpoint {
    pub(crate) fn method(&self) -> &str {
        &self.resource.operations[&self.name].method
    }
    pub(crate) fn path(&self) -> &str {
        self.alias
            .as_deref()
            .unwrap_or(&self.resource.operations[&self.name].path)
    }
}
