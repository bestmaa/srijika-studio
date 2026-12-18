RESOURCE = r'''{
  "id": "orders",
  "fields": {
    "id": { "type": "uuid", "primary": true },
    "internal_note": { "type": "text", "private": true },
    "note": { "type": "text", "writable": true, "filter": true, "sort": true },
    "status": { "type": "text", "filter": true, "sort": true },
    "shipping_cents": { "type": "integer" },
    "cancel_count": { "type": "integer" }
  },
  "operations": {
    "list": { "policy": "reader" },
    "read": { "policy": "reader" },
    "create": { "policy": "editor" },
    "update": { "policy": "editor" },
    "cancel": { "policy": "editor", "input": { "grams": { "type": "integer", "required": true } } }
  }
}'''
