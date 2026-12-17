# Go Orders

Generate a Go service from [Orders](src/features/orders/orders.resource.ts) and its [Go bindings](srijika.bindings.json). The example accepts `authorization: Bearer demo` and keeps rows in memory until the process exits. Use it only with disposable data.

## Build a local copy

Start at the repository root with the [workspace tools](../../docs/DEVELOPMENT.md) and Go 1.22 or later. Run the commands in one shell. The example's Go build needs only the standard library and the generated module.

```sh
pnpm cli:build
cli="$PWD/packages/cli/dist/cli.mjs"
work="$(mktemp -d)"
api="$work/api"
mkdir "$api"
cp -R examples/go-orders/src examples/go-orders/go.mod examples/go-orders/srijika.bindings.json "$api/"
node "$cli" backend check "$api" --architecture-only --target go --json
node "$cli" backend bindings "$api" --target go --json
node "$cli" backend generate "$api" --generator go --json > "$work/plan.json"
cat "$work/plan.json"
```

Check that the preview succeeded. Review `directory` and `changes`. Stop on conflicts. Apply only the plan you reviewed.

```sh
plan="$(node -p 'require(process.argv[1]).planId' "$work/plan.json")"
node "$cli" backend generate "$api" --generator go --apply "$plan"
out="$api/.srijika/generated/backend/go"
bin="$work/srijika-service"
(cd "$out" && GOWORK=off GOPROXY=off go build -o "$bin" ./cmd/srijika-service)
```

## Test the standalone binary

On Linux or WSL, run the executable with an empty search path. The four requests use one process.

```sh
env -i PATH="" "$bin" <<'NDJSON'
{"method":"GET","path":"/api/orders"}
{"method":"POST","path":"/api/orders","headers":{"authorization":"Bearer demo"},"body":{}}
{"method":"POST","path":"/api/orders","headers":{"authorization":"Bearer demo"},"body":{"note":"Lunch","amount":1200,"paid":false}}
{"method":"GET","path":"/api/orders?filter.note=Lunch&limit=1","headers":{"authorization":"Bearer demo"}}
NDJSON
```

Expect 403 for missing access, 400 for missing `note`, 201 with an order ID and 200 with the filtered list. Check that `paid` remains `false` and `internal_note` stays private. End of input closes the service.

See [the Go service guide](../../docs/BACKEND_GO_SERVICE.md) to change a policy, implement cancellation, regenerate the module and test it again.

To serve the same operations on loopback, follow the [standard Go server example](../go-http/README.md).
