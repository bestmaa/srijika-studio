# Orders in Go

This local compatibility experiment runs two routes from the [Rust Orders declaration](../rust-orders/src/features/orders/orders.resource.ts) using Go's standard HTTP library and an in-memory store. It has a fixed demo credential and no persistent data. Keep it off production systems.

## Build and start

Use Go 1.22 or later and a [source checkout](../../docs/DEVELOPMENT.md) with its workspace dependencies installed. Run the following from the repository root on Linux or WSL.

```sh
pnpm cli:build
work="$(mktemp -d)"
node packages/cli/dist/cli.mjs backend ir examples/rust-orders --target rust > "$work/orders.json"
(cd examples/go-prototype && go build -o "$work/orders" .)
mkdir "$work/empty"
(cd "$work/empty" && PATH='' "$work/orders" "$work/orders.json")
```

The CLI validates the example's existing Rust bindings and writes the [private backend model](../../docs/BACKEND_IR.md). The Go binary reads this file at startup. It needs neither Node.js nor a Rust executable. Keep the model private because it includes storage-only fields.

## Create and read an order

Keep the process running. In another terminal, set `origin` to the printed loopback URL, replacing `PORT` with the assigned port.

```sh
origin='http://127.0.0.1:PORT'
curl -i "$origin/api/orders" \
  -H 'Authorization: Bearer demo' \
  -H 'Content-Type: application/json' \
  --data '{"note":"Lunch","paid":false,"amount":1200,"placed":"2026-01-02T10:30:00.123+05:30"}'
```

Expect 201. Copy `data.id` from the response into `id` below. The read should return 200 with the same ID, `paid: false` and `placed` equal to `2026-01-02T05:00:00.123Z`. Repeating the read without credentials should return 403.

```sh
id='ORDER_ID'
curl -i "$origin/api/orders/$id" -H 'Authorization: Bearer demo'
curl -i "$origin/api/orders/$id"
```

To verify the request size limit, scalar validation, unsupported routes, concurrent inserts and cancellation locally, run `go test -race ./...` from `examples/go-prototype` with a C compiler installed.

Press Ctrl+C in the first terminal to stop the service. Restarting it discards the orders. See the [compatibility report](../../docs/BACKEND_GO_PROTOTYPE.md) for the three-runtime checks and limits.
