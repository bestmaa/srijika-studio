use serde_json::{Value, json};
use srijika_operations::{Error, Reply};
pub struct Outcome {
    pub reply: Reply,
    pub cookie: Option<String>,
}
impl Outcome {
    pub fn new(reply: Reply) -> Self {
        Self {
            reply,
            cookie: None,
        }
    }
    pub fn data(value: Value) -> Self {
        Self::new(Reply {
            status: 200,
            body: json!({"data":value}),
        })
    }
    pub(crate) fn denied() -> Self {
        Self::new(Error::new(401, "Invalid login.").into())
    }
}
