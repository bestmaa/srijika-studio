use crate::Reply;
use serde_json::Value;
impl Reply {
    pub(crate) fn success(status: u16, body: Value) -> Self {
        Self {
            status,
            body: if status == 204 { Value::Null } else { body },
        }
    }
}
