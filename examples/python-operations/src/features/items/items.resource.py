RESOURCE = r'''{
  "id": "items",
  "fields": {
    "id": { "type": "uuid", "primary": true },
    "title": { "type": "text", "writable": true, "required": true, "sort": true },
    "stock": { "type": "integer", "filter": true, "sort": true, "writable": true },
    "ready": { "type": "boolean", "filter": true, "writable": true },
    "stocked": { "type": "timestamp", "writable": true }
  },
  "operations": {
    "list": { "policy": "reader" },
    "read": { "policy": "reader" },
    "create": { "policy": "editor" },
    "update": { "policy": "editor" },
    "delete": { "policy": "editor" }
  }
}'''
