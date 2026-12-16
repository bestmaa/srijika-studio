use super::{Call, Value, json};
use crate::Resource;

pub(super) fn orders() -> Resource {
    serde_json::from_value(json!({
        "id":"orders",
        "fields":{
            "id":{"type":"uuid","primary":true},
            "amount":{"type":"integer","filter":true,"sort":true,"writable":true},
            "note":{"type":"text","writable":true},
            "tenant":{"type":"text","required":true,"private":true}
        },
        "operations":{"cancel":{"method":"POST","path":"/api/orders/:id/cancel",
            "policy":"own","success":200,"input":{"grams":{"type":"integer","required":true}}}}
    }))
    .unwrap()
}

pub(super) fn call<'a>(r: &'a Resource, operation: &'a str, input: &'a Value) -> Call<'a> {
    Call {
        resource: r,
        operation,
        route: &r.operations["cancel"],
        id: None,
        input,
        query: &[],
        actor: &Value::Null,
    }
}
