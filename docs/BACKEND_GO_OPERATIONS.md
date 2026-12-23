# Run Go Orders on PostgreSQL

The [Go Orders host](../examples/go-postgres/README.md) serves managed CRUD operations and a handwritten cancellation action. It uses the [Go storage adapter](BACKEND_GO_POSTGRES.md) and a single [operation dispatcher](../packages/go-operations/go.mod) for HTTP and direct calls. The compiled executable runs without Node.js.

To run a local workspace without a PostgreSQL server, choose [SQLite during workspace setup](BACKEND_NATIVE_SQLITE.md). The example below uses PostgreSQL.

This walkthrough uses bearer tokens. For first-owner setup, existing account sessions or a custom identity provider, see [Go identity](BACKEND_GO_IDENTITY.md). Use [Team access](BACKEND_GO_PERMISSIONS.md) for roles, API grants and Connections.

For a static binary, a container or a switch from Hono or Rust, follow [Deploy Go Orders and switch runtimes](BACKEND_GO_ROLLOUT.md).

The sample calculates shipping locally. To call a compiled worker or an HTTP service through a typed action, see [Go and Rust gateways](BACKEND_NATIVE_GATEWAYS.md).

## Run the integration test

From a [source checkout](DEVELOPMENT.md) on Linux or WSL, use a non-root account with Go 1.25 or newer, workspace dependencies and PostgreSQL server tools. The test creates its own disposable cluster.

```sh
SRIJIKA_TEST_GO=1 SRIJIKA_TEST_POSTGRES_BIN="$(pg_config --bindir)" \
pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts \
  test/backend-go-operations.test.ts
```

Confirm the [binary test](../packages/developer-engine/test/backend-go-operations.test.ts) ran. It uses the existing client and [Orders requests](../packages/developer-engine/test/compatibility/orders.ts) to check permissions, invalid input, pagination, concurrent cancellation and rollback. The steps below let you build the same service, change the code and inspect a saved record.

## Generate and build

From the repository root, run the commands in one shell. Use a temporary API copy to keep generated files and the Go workspace out of the checkout. The generator is `go-postgres`. The binding target for migration and client commands is `go`.

```sh
pnpm cli:build
repo="$PWD"
cli="$repo/packages/cli/dist/cli.mjs"
work="$(mktemp -d)"
api="$work/examples/go-postgres"
mkdir -p "$api"
cp -R examples/go-postgres/cmd examples/go-postgres/src \
  examples/go-postgres/go.mod examples/go-postgres/srijika.bindings.json "$api/"
node "$cli" backend generate "$api" --generator go-postgres --json > "$work/plan.json"
cat "$work/plan.json"
```

Review the [generation plan](BACKEND_GENERATION.md). Stop on conflicts. Apply the reviewed plan and include the generated module alongside the host, HTTP adapter, storage, operations and identity modules.

```sh
plan="$(node -p 'require(process.argv[1]).planId' "$work/plan.json")"
node "$cli" backend generate "$api" --generator go-postgres --apply "$plan"
out="$api/.srijika/generated/backend/go-postgres"
(
  cd "$work"
  GOWORK=off go work init "$api" "$out" "$repo/examples/go-http" \
    "$repo/packages/go-storage" "$repo/packages/go-operations" "$repo/packages/go-identity"
)
bin="$work/orders"
(cd "$api" && GOWORK="$work/go.work" go build -mod=readonly -trimpath \
  -ldflags='-s -w' -o "$bin" ./cmd/orders)
```

Inside `$out`, `routes.json` holds the endpoint definitions, `bindings.go` calls the registered hooks and `model/models.go` defines typed rows and inputs. Keep those generated files private because they include server-only fields. Share the [public client](BACKEND_PUBLIC_API.md) with frontends. Preview and apply a new plan after changing declarations or bindings. Rebuild after changing Go code. Reuse the existing `go.work` while those module paths stay the same.

## Write and test a custom action

1. In the [Orders declaration](../examples/go-postgres/src/features/orders/orders.resource.ts), `cancel` names the `editor` policy and declares a required integer `grams`. [Items](../examples/go-postgres/src/features/items/items.resource.ts) shows a resource with delete enabled.
2. In [the binding map](../examples/go-postgres/srijika.bindings.json), register `orders.cancel` under `targets.go.actions` with its file and exported symbol `Cancel`. Keep the action under `src/features/orders/operations/cancel`.
3. The dispatcher applies the policy, locks the selected row and validates the action input. The [action](../examples/go-postgres/src/features/orders/operations/cancel/cancel.go) receives the active transaction and a typed input. Match this signature when adapting the example.

```go
func Cancel(ctx context.Context, tx storage.Transaction, call operations.Call,
    row model.Row_orders, input model.Action_orders_cancel) (model.Row_orders, error)
```

Check `row.F_status` before changing an order. A second call that finds `cancelled` returns the stored row unchanged. The first call writes `cancelling`, calculates the price with `shipping.Quote(input.F_grams)` and [records the final status, cents and count](../examples/go-postgres/src/features/orders/operations/cancel/finish.go). Bind `row.F_id` as `storage.UUID`. Use the supplied `tx` throughout and return errors so the transaction rolls back. Respect request cancellation in long-running work. Database rollback cannot undo an external side effect.

Keep reusable calculations in [shared shipping](../examples/go-postgres/src/shared/shipping/quote.go). Other features can import `example.org/orders-pg/src/shared/shipping` without reaching into Orders. Add this focused test to the temporary copy and run it in the same Go workspace.

```sh
cat > "$api/src/shared/shipping/rate_test.go" <<'GO'
package shipping

import "testing"

func TestOrderRate(t *testing.T) {
    cents, err := Quote(100)
    if err != nil || cents != 110 {
        t.Fatalf("100 g returned %d cents, error %v", cents, err)
    }
    if _, err := Quote(-1); err == nil {
        t.Fatal("expected a negative weight to fail")
    }
}
GO
(cd "$api" && GOWORK="$work/go.work" go test -mod=readonly ./src/shared/shipping)
node "$cli" backend check "$api" --architecture-only --target go
```

The [Go architecture check](BACKEND_GO_ARCHITECTURE.md) enforces feature boundaries and the 28-line limit for handwritten code. Go compilation checks the callback types. To exercise authorization and locking, send the request through the dispatcher instead of calling `Cancel` directly.

## Prepare a disposable database

Use an empty PostgreSQL database reserved for this exercise. For an existing project, retain its [approved migration history](BACKEND_POSTGRES.md) and rehearse any changes on a backup first.

```sh
node "$cli" backend migrate plan "$api" --target go --dry-run
```

Review the SQL. Give the migration job its own `MIGRATION_DATABASE_URL`, write the migration files and inspect the pending batch.

```sh
node "$cli" backend migrate plan "$api" --target go
node "$cli" backend migrate inspect "$api"
```

Expect one new migration. If inspection returns a review ID, [review the pending SQL](BACKEND_POSTGRES.md#review-and-deploy-a-pending-batch) before continuing. Otherwise apply the reviewed migration once.

```sh
node "$cli" backend migrate apply "$api"
node "$cli" backend migrate inspect "$api"
unset MIGRATION_DATABASE_URL
```

Require an empty pending list. As the migration owner, grant the existing [runtime login](BACKEND_DATABASE_SETUP.md#use-separate-postgresql-roles) access. Replace `shop_app` with the application role.

```sql
GRANT USAGE ON SCHEMA srijika_data, srijika_meta TO shop_app;
GRANT SELECT ON srijika_meta.migrations TO shop_app;
GRANT SELECT, INSERT, UPDATE ON srijika_data.orders TO shop_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON srijika_data.items TO shop_app;
```

Export `DATABASE_URL` for that restricted login on the same database. Follow the [Go connection requirements](BACKEND_GO_POSTGRES.md#connect-and-size-the-pool) for credentials and TLS. Verify the schema before starting the server. The Go service never applies migrations.

```sh
node "$cli" backend migrate verify "$api" --target go
```

## Set access for both transports

The [host](../examples/go-postgres/cmd/orders/app.go) uses three distinct bearer tokens in this example. It passes the database pool and authentication hooks to the generated `service.NewWithBindings(db, hooks)` constructor. To change the transport, preserve the original request context and call `Dispatch(ctx, request)` on the same service.

[`Identify`](../examples/go-postgres/src/shared/access/access.go) reads the bearer token. The [reader](../examples/go-postgres/src/shared/access/policy.go) and [editor](../examples/go-postgres/src/shared/access/editor.go) policies return an `operations.Scope` for permitted requests.

| Environment variable   | Allowed operations                                                             |
| ---------------------- | ------------------------------------------------------------------------------ |
| `SRIJIKA_EDITOR_TOKEN` | List, read, create, update and cancel orders. Full CRUD on items.              |
| `SRIJIKA_READER_TOKEN` | List and read orders and items.                                                |
| `SRIJIKA_SCOPED_TOKEN` | List and read only `id` and `note` on orders whose note equals `Beta updated`. |

`Filter` adds row conditions to the client's query. `Readable` and `Writable` narrow the declared fields. A nil slice adds no restriction. An empty slice permits no fields. A private field such as `internal_note` stays hidden in either case. Replace the example tokens and note condition with a trusted identity provider and a tenant or ownership rule before deployment.

The [managed alias](BACKEND_BINDINGS.md) `GET /api/tickets/:id` maps to `orders.read`. On an alias request, the hook sees `call.Path` as `/api/tickets/:id` and `call.Canonical` as `/api/orders/:id`. Test it with the same credentials as `GET /api/orders/:id`. Both should return the same visible fields. A denied operation returns 403. Reading a row outside the caller's scope returns 404. For URLs ending in a slash, [declare each exact alias](BACKEND_GO_HTTP.md#keep-existing-go-urls) and keep both route grants.

## Try a cancellation and verify rollback

This Python 3 check generates temporary tokens and starts the binary with an empty executable path. It creates an order in `--direct` mode, then reads it over loopback HTTP after a restart. Use a fresh test database each run because order notes are unique.

```sh
python3 - "$bin" <<'PY'
import json, os, secrets, subprocess, sys, urllib.error, urllib.request

env = {"DATABASE_URL": os.environ["DATABASE_URL"], "PATH": ""}
for role in ("EDITOR", "READER", "SCOPED"):
    env["SRIJIKA_" + role + "_TOKEN"] = secrets.token_hex(32)

def headers(role):
    return {"authorization": "Bearer " + env["SRIJIKA_" + role + "_TOKEN"],
            "content-type": "application/json"}

create = {"method": "POST", "path": "/api/orders",
          "headers": headers("EDITOR"), "body": {"note": "Beta updated"}}
raw = subprocess.check_output([sys.argv[1], "--direct"], env=env, text=True,
                              input=json.dumps(create) + "\n", timeout=15)
reply = json.loads(raw)
assert reply["status"] == 201
row = reply["body"]["data"]
assert "internal_note" not in row

with subprocess.Popen([sys.argv[1], "--port", "0"], env=env,
                      stdout=subprocess.PIPE, text=True) as server:
    try:
        origin = server.stdout.readline().strip()
        assert origin.startswith("http://127.0.0.1:")
        path = "/api/orders/" + row["id"]

        def call(url, role, status, grams=None):
            body = None if grams is None else json.dumps({"grams": grams}).encode()
            req = urllib.request.Request(origin + url, data=body, headers=headers(role))
            try:
                result = urllib.request.urlopen(req, timeout=10)
            except urllib.error.HTTPError as error:
                result = error
            with result:
                assert result.status == status, result.status
                return json.load(result)

        ticket = call("/api/tickets/" + row["id"], "SCOPED", 200)
        assert ticket["data"] == {"id": row["id"], "note": "Beta updated"}
        call(path + "/cancel", "READER", 403, 100)
        failed = call(path + "/cancel", "EDITOR", 502, -1)
        assert failed == {"error": "Gateway worker stopped."}
        assert call(path, "READER", 200)["data"] == row
        saved = call(path + "/cancel", "EDITOR", 200, 100)
        assert saved["data"] == dict(row, status="cancelled", shipping_cents=110, cancel_count=1)
        assert call(path + "/cancel", "EDITOR", 200, 250) == saved
        print("Verified restart, access, rollback and a single cancellation.")
    finally:
        server.terminate()
PY
```

## Debug a request

- Compare both transports using the same actor. Direct mode accepts one JSON request per line. Header names are case-insensitive. It rejects duplicate names and replies with `{status, body}`. HTTP sends the status code and body directly. Use `Content-Type: application/json` for POST and PATCH. Keep direct lines under 1 MiB and HTTP bodies at or below 1 MiB. Keep credentials out of logs.
- For 400, verify input types, filters, sorting and page limits. As the reader, try `GET /api/orders?filter.note=Beta%20updated&sort=note&limit=1&offset=0`. Private and unreadable fields cannot be used to filter or sort.
- Orders disables delete, so an Orders DELETE returns 404. An editor can delete an item and receive 204 with an empty HTTP body or `body: null` in direct mode.
- A duplicate order note returns 409. A negative weight on an active order simulates a shipping failure and returns 502. Re-read the order to confirm the failed change rolled back.
- For 503 or 504, check pool capacity, lock contention and request deadlines. Verify the saved state before retrying a write.
