pub const RESOURCE: &str = r#"{
  "id": "orders",
  "fields": {
    "id": { "type": "uuid", "primary": true },
    "note": { "type": "text", "required": true, "writable": true, "filter": true, "sort": true },
    "paid": { "type": "boolean", "writable": true },
    "amount": { "type": "integer", "writable": true },
    "placed": { "type": "timestamp", "writable": true },
    "internal_note": { "type": "text", "private": true }
  },
  "operations": {
    "list": { "policy": "staff" },
    "read": { "policy": "staff" },
    "create": { "policy": "staff" },
    "update": { "policy": "staff" },
    "delete": { "policy": "staff" },
    "cancel": { "policy": "staff", "input": { "reason": { "type": "text", "required": true } } }
  }
}"#;
