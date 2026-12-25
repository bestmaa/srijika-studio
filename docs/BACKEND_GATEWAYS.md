# Call a service or compiled program from an action

Keep a small calculation in an ordinary function when it shares the service's runtime. Choose a local worker for a compiled library or program that you can ship beside the API. Choose HTTP when another team deploys the implementation independently.

TypeScript, Rust, Go and [Python](BACKEND_PYTHON_GATEWAYS.md) use the same version 1 gateway declaration and messages. For a runnable PostgreSQL example and deployment bindings, see [Call a gateway from Rust or Go](BACKEND_NATIVE_GATEWAYS.md).

## Declare the contract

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

Save this as `srijika.gateways.json`. Both input and output must match the exact field names and scalar types. A gateway can be called only by the custom actions named in `operations`. Resource list, read, create, update and delete operations cannot be listed. Supported types are `integer` (a safe JSON integer), `boolean` and `text`. Each frame is limited to 64 KiB and each text field to 16 KiB. The compiler inspects declarations without launching a worker or making a network request.

## Bind a TypeScript action

In `srijika.server.ts`, bind the gateway to a deployment endpoint. For a native worker, place the compiled executable in the API directory tree and select it by Node platform and architecture. The path must resolve to a regular file in that tree. No shell command is accepted. For an HTTP service, change the declaration's mode to `http` and use the HTTP binding below in its place.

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

A third argument can check a business constraint after validating the response shape. For example, the [shipping action](../examples/native-gateways/src/features/orders/operations/quote/quote.ts) checks that the price fits the nonnegative range of a PostgreSQL integer. A predicate returning false rejects the reply with 502 and rolls back the transaction. Keep this check synchronous and free of side effects.

Bind this function under `actions['orders.quote']`. Declare the projected `shipping_cents` field on the resource. To persist the quote, update the row through the action's database connection. See [side effects and retries](#side-effects-and-retries) before calling a service that changes external state.

## Wire format and lifecycle

For HTTP, accept a JSON POST and return a successful response with one JSON object. For native workers, read a newline-terminated UTF-8 JSON object from standard input, write one JSON response line to standard output and flush. Support repeated input lines and stop on end of input. Echo the same correlation ID and protocol version. Reserve standard output for replies.

```text
{"version":1,"id":"00e1e388-3794-4f21-8150-c3ebbbfeb27e","gateway":"shipping","input":{"grams":100}}
{"version":1,"id":"00e1e388-3794-4f21-8150-c3ebbbfeb27e","output":{"cents":110,"sequence":1}}
```

A successful reply has exactly three members, `version`, `id` and `output`. Send additional tracing metadata outside the response body. Duplicate keys in either object, including equivalent escaped names, fail the call with status 502. Reply IDs must match the request and the output must contain exactly the declared scalar fields.

A numeric token must represent an exact integer between `-9007199254740991` and `9007199254740991`, inclusive. Use at most 128 characters and a decimal exponent between -128 and 128. For example, `42`, `42.0` and `4.2e1` give the same result. A worker returning `9007199254740990.5` gets a 502 even on hosts that would usually round this value to an integer. The [shared response cases](../tests/fixtures/backend/gateway-responses.json) preserve raw JSON strings so tests can detect rounding and duplicate keys.

Each gateway admits up to `concurrency` calls at once per client (1–16, default 1). Set `timeoutMs` between 1 and 30000 (default 3000). The TypeScript host reuses healthy workers until shutdown and discards failed workers. Rust and Go run a fresh process for each call. Keep business state outside the worker.

| Status | Condition                                                                          |
| ------ | ---------------------------------------------------------------------------------- |
| 400    | Invalid input or oversized request                                                 |
| 403    | Operation is outside the gateway allowlist                                         |
| 502    | Incompatible reply, wrong version or ID, failed worker or unsuccessful HTTP status |
| 503    | Gateway is busy or closed                                                          |
| 504    | Timeout or cancellation                                                            |

## Side effects and retries

A pure quote is safe to recompute. Propagate a gateway failure from the action so its database writes roll back. A timeout or rollback cannot undo a remote reservation, payment or notification that already succeeded.

Keep external writes outside retryable database work. One option is to store an outbox entry with a stable business key in the same transaction as the order. After commit, deliver that entry and have the receiver deduplicate by key. If an external write must happen during an action, require equivalent idempotency and a way to reconcile an unknown result. The gateway generates a fresh correlation ID for each call. Reuse the business key across attempts and declare it in the input contract.

## Inspect dependencies

The graph connects the declared operations to `gateway/shipping` and an opaque external implementation. To describe internals without executing or downloading a program, obtain a compatible manifest from the service owner. Store it as `gateways/shipping.manifest.json` and set `"manifest":"gateways/shipping.manifest.json"` on the declaration. Version 1 has the shape `{"version":1,"dependencies":["carrier-rates"]}`. The graph displays these external dependencies when you inspect the gateway upstream.

The [C worker fixture](../tests/fixtures/backend/shipping.c) handles the fixed sample frames. The integration test compiles and exercises it, including reuse and replacement after a failed call. Rust or C++ workers use the same line protocol.
