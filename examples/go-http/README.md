# Serve Go Orders with net/http

Build a standard-library HTTP server for the [generated Go service](../../docs/BACKEND_GO_SERVICE.md). It listens on loopback and stores orders in memory. Keep the fixed `Bearer demo` credential local to this exercise.

## Prepare the service

Start in the repository root with the [workspace dependencies](../../docs/DEVELOPMENT.md) and Go 1.22 or newer. These Linux or WSL commands use one shell and a disposable workspace. The standard server builds offline without a router dependency.

```sh
pnpm cli:build
cli="$PWD/packages/cli/dist/cli.mjs"
work="$(mktemp -d)"
api="$work/go-orders"
mkdir "$api"
cp -R examples/go-orders/src examples/go-orders/go.mod examples/go-orders/srijika.bindings.json "$api/"
cp -R examples/go-http examples/go-chi "$work/"
node "$cli" backend generate "$api" --generator go --json > "$work/plan.json"
cat "$work/plan.json"
```

Review the plan and stop on conflicts. Apply the exact plan, then include the application, generated module and adapter in the Go workspace. The Chi module stays outside the build until you select it.

```sh
plan="$(node -p 'require(process.argv[1]).planId' "$work/plan.json")"
node "$cli" backend generate "$api" --generator go --apply "$plan"
(
  cd "$work"
  GOWORK=off go work init ./go-orders ./go-orders/.srijika/generated/backend/go ./go-http
  GOWORK="$work/go.work" GOPROXY=off go build -mod=readonly -o "$work/standard" ./go-http/cmd/standard
)
"$work/standard" --port 0 --concurrency 2 --deadline-ms 1000
```

## Try the routes

The server prints a loopback address. Open another terminal and replace `PORT` with the port it printed.

```sh
origin='http://127.0.0.1:PORT'
curl -i "$origin/api/orders"
curl -i "$origin/api/orders" -H 'Authorization: Bearer demo' \
  -H 'Content-Type: application/json' --data '{"note":"Lunch","paid":false}'
curl -i "$origin/api/orders?filter.note=Lunch&limit=1" -H 'Authorization: Bearer demo'
```

Expect 403 without credentials, 201 on create and 200 with the filtered list. Replace `ORDER_ID` below with the returned UUID.

```sh
id='ORDER_ID'
curl -i "$origin/api/orders/$id/cancel" -H 'Authorization: Bearer demo' \
  -H 'Content-Type: application/json' --data '{"reason":"Duplicate"}'
curl -i "$origin/api/orders/$id" -H 'Authorization: Bearer demo'
```

Both return 200. The order's note becomes `Duplicate`, `paid` stays false and `internal_note` stays private. Press Ctrl+C in the server terminal and wait for shutdown.

Continue with [the Chi example](../go-chi/README.md) using the same `work` directory, or [mount Orders in your own server](../../docs/BACKEND_GO_HTTP.md#mount-in-an-existing-server).
