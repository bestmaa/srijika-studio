use crate::Request;

impl Request {
    pub(crate) fn for_api(mut self) -> Self {
        if !matches!(self.method.as_str(), "POST" | "PATCH") {
            self.body = serde_json::Value::Null;
        }
        self
    }
}

#[cfg(test)]
mod tests;
