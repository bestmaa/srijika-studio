# Call a service or compiled program from an action

Declare the boundary in the API directory. This example assumes an Orders resource with a custom `quote` operation and its own operation policy.

```json
{
  "version": 1,
  "gateways": {
    "shipping": {
      "mode": "native",
      "operations": ["orders.quote"],
      "input": { "grams": "integer" },
      "output": { "cents": "integer", "sequence": "integer" },
      "timeoutMs": 3000,
      "concurrency": 2
    }
  }
}
```

Save this as `srijika.gateways.json`. Required property names and scalar types are checked on input and output. Supported types are `integer` (a safe JSON integer), `boolean` and `text`. Each frame is limited to 64 KiB and each text field to 16 KiB. The compiler inspects declarations without launching a worker or making a network request.

In `srijika.server.mjs`, bind the gateway to a deployment endpoint. For a native worker, place the compiled executable in the API directory tree and select it by Node platform and architecture. The path must resolve to a regular file in that tree. No shell command is accepted. For an HTTP service, change the declaration's mode to `http` and use the HTTP binding below in its place.

```js
const nativeShipping = {
  executables: { 'linux-x64': 'bin/shipping', 'win32-x64': 'bin/shipping.exe' },
};
const serviceShipping = { url: process.env.SHIPPING_URL };
```

Put the selected object under `gateways.shipping` in the exported server configuration. HTTP bindings can include headers loaded from environment variables. An action receives the gateway function together with the authenticated actor, row, input and transactional database connection.

```js
async function quote({ gateway, row, input }) {
  const { cents } = await gateway('shipping', { grams: input.grams });
  return { ...row, shipping_cents: cents };
}
```

Bind this function under `actions['orders.quote']`. Declare the projected `shipping_cents` field on the resource. To persist the quote, update the row through the action's database connection. A remote side effect has its own transaction. For payment or other irreversible calls, implement an application idempotency strategy.

## Wire format and lifecycle

For HTTP, accept a JSON POST and return a successful response with one JSON object. For native workers, read a newline-terminated UTF-8 JSON object from standard input, write one JSON response line to standard output and flush. A worker can process successive requests. Echo the same correlation ID and protocol version.

```json
{"version":1,"id":"request-id","gateway":"shipping","input":{"grams":100}}
{"version":1,"id":"request-id","output":{"cents":110,"sequence":1}}
```

Each gateway admits up to its configured concurrency (1–16). Excess calls return 503. Invalid caller input returns 400. A bad version, ID, response shape, worker exit or unsuccessful HTTP status returns 502. Timeout or cancellation returns 504. A failed native worker is discarded. Completed workers remain available until the backend closes. The runtime validates each platform binding before serving traffic.

## Inspect dependencies

The graph connects the declared operations to `gateway/shipping` and an opaque external implementation. To describe internals without executing or downloading a program, obtain a compatible manifest from the service owner. Store it as `gateways/shipping.manifest.json` and set `"manifest":"gateways/shipping.manifest.json"` on the declaration. Version 1 has the shape `{"version":1,"dependencies":["carrier-rates"]}`. The graph displays these external dependencies when you inspect the gateway upstream.

The [C worker fixture](../tests/fixtures/backend/shipping.c) handles the fixed sample frames. The integration test compiles and exercises it, including reuse and replacement after a failed call. Rust or C++ workers use the same line protocol.
