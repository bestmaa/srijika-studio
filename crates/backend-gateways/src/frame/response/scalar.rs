use super::{Error, Fields, Result, Value, number::integer};

impl Fields {
    pub(super) fn scalar(&self, name: &str) -> Result<Value> {
        let raw = self.0.get(name).ok_or(Error::FAILED)?.get();
        match raw.as_bytes()[0] {
            b'"' | b't' | b'f' => serde_json::from_str(raw).map_err(|_| Error::FAILED),
            b'-' | b'0'..=b'9' => integer(raw).map(Value::from).ok_or(Error::FAILED),
            _ => Err(Error::FAILED),
        }
    }
}
