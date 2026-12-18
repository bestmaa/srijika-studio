# Run Rust Orders on PostgreSQL

The [Orders application](../examples/rust-postgres/Cargo.toml) runs the same authorized operations over loopback HTTP and through direct calls. The CLI generates Rust bindings and typed models at build time. The release binary needs PostgreSQL and runs without Node.js.

To run a local workspace without a PostgreSQL server, choose [SQLite during workspace setup](BACKEND_NATIVE_SQLITE.md). The example below uses PostgreSQL.

This walkthrough uses bearer tokens. For browser setup and managed login, see [Rust identity](BACKEND_RUST_IDENTITY.md). Use [Team access](BACKEND_RUST_PERMISSIONS.md) to grant routes, control the panel and restrict individual accounts.

The sample calculates shipping locally. To call a compiled worker or an HTTP service through a typed action, see [Rust and Go gateways](BACKEND_NATIVE_GATEWAYS.md).

## Start with the integration test

From a [source checkout](DEVELOPMENT.md) on Linux or WSL, use a non-root account with the workspace dependencies, Rust, PostgreSQL server tools and native TLS build dependencies installed.

```sh
SRIJIKA_TEST_RUST=1 SRIJIKA_TEST_POSTGRES_BIN="$(pg_config --bindir)" \
pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts \
  test/backend-rust-operations.test.ts
```

Check that the [release binary test](../packages/developer-engine/test/backend-rust-operations.test.ts) ran. It uses its own disposable database, exercises the [Orders requests](../packages/developer-engine/test/compatibility/orders.ts), direct calls, restricted access and concurrent cancellation, then checks persisted rows through the original client. The managed admin and owner-session tests are separate.

The suite also checks the 28-line limit for handwritten Rust files in the example and the operations crate. It checks ownership on the isolated operations source tree. When moving a macro, review its [declared dependencies](../crates/backend-operations/srijika.rust.json) with the [Rust architecture guide](BACKEND_RUST_ARCHITECTURE.md).

## Find the code to edit

| File                                                                                                   | Purpose                                                                                                |
| ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| [Orders declaration](../examples/rust-postgres/src/features/orders/orders.resource.ts)                 | Enable operations, select writable, sortable and filterable fields and declare the cancellation input. |
| [Items declaration](../examples/rust-postgres/src/features/items/items.resource.ts)                    | Compare a full CRUD resource with Orders, which disables deletion.                                     |
| [Rust bindings](../examples/rust-postgres/srijika.bindings.json)                                       | Map authentication, policies and actions to handwritten Rust symbols.                                  |
| [Shared access](../examples/rust-postgres/src/shared/access/mod.rs)                                    | Identify the caller and set the permitted rows and fields. Replace the example tokens here.            |
| [Cancellation action](../examples/rust-postgres/src/features/orders/operations/cancel/mod.rs)          | Change the business rule inside the transaction.                                                       |
| [Private shipping helper](../examples/rust-postgres/src/features/orders/operations/cancel/shipping.rs) | Compute shipping for this operation. Keep shared functions under `src/shared`.                         |

Both transports call [`Service::dispatch`](../crates/backend-operations/src/service.rs). It authenticates the request, matches a route and asks the policy for a scope. The [operations crate](../crates/backend-operations/Cargo.toml) combines that scope with the request filters, validates inputs and projects readable fields. The [storage crate](BACKEND_RUST_POSTGRES.md) owns connection pooling and transactions.

To replace the HTTP library, translate the request to [`Request`](../crates/backend-operations/src/request.rs) and pass it through the same dispatcher. Keep authentication and policy decisions there. Calling the cancellation function directly would bypass authorization and row locking.

## Generate and build

Run these commands from the checkout root in one shell. This disposable copy retains the paths Cargo needs and leaves the original files untouched. The generator name is `rust-postgres`. The binding target remains `rust`.

```sh
pnpm cli:build
cli="$PWD/packages/cli/dist/cli.mjs"
work="$(mktemp -d)"
api="$work/examples/rust-postgres"
for dir in crates/backend-storage crates/backend-operations crates/backend-identity examples/rust-postgres; do
  mkdir -p "$work/$dir"
  cp -R "$dir/src" "$dir/Cargo.toml" "$work/$dir/"
done
cp examples/rust-postgres/Cargo.lock examples/rust-postgres/srijika.bindings.json "$api/"
node "$cli" backend generate "$api" --generator rust-postgres --json > "$work/plan.json"
cat "$work/plan.json"
```

Review the [generation plan](BACKEND_GENERATION.md) and stop on conflicts. Apply its exact ID.

```sh
plan="$(node -p 'require(process.argv[1]).planId' "$work/plan.json")"
node "$cli" backend generate "$api" --generator rust-postgres --apply "$plan"
cargo build --locked --release --manifest-path "$api/Cargo.toml" --target-dir "$work/build"
bin="$work/build/release/srijika-orders"
```

Keep `.srijika/generated/backend/rust-postgres/` private. It contains resource metadata in `resources.json`, typed inputs and rows in `models.rs` and the binding calls in `mod.rs`. The handwritten [host](../examples/rust-postgres/src/main.rs) imports that module. If switching from the [in-memory service](BACKEND_RUST_SERVICE.md), adapt the callbacks to the [asynchronous Rust interfaces](../crates/backend-operations/src/bindings.rs). Cargo checks the signatures.

Edit the original declarations and bindings, preview again and apply the new plan. Rebuild after changing any Rust source. Recheck the [public client contract](BACKEND_PUBLIC_API.md) before releasing API changes.

Before deploying this binary, [pin its approved migration history and rehearse rollback](BACKEND_RUST_ROLLOUT.md).

## Prepare a disposable database

Use an empty PostgreSQL database reserved for this exercise. The next steps write data. For an existing project, retain its [approved migrations](BACKEND_POSTGRES.md) and review changes on a copy first.

```sh
node "$cli" backend migrate plan "$api" --target rust --dry-run
```

Review the SQL. Supply the migration owner's `MIGRATION_DATABASE_URL` to the migration job and create the migration files.

```sh
node "$cli" backend migrate plan "$api" --target rust
node "$cli" backend migrate inspect "$api"
```

Expect one pending migration for the new database. If inspection reports a review ID, follow the [review procedure](BACKEND_POSTGRES.md#review-and-deploy-a-pending-batch) before proceeding. Otherwise apply the reviewed migration once.

```sh
node "$cli" backend migrate apply "$api"
node "$cli" backend migrate inspect "$api"
unset MIGRATION_DATABASE_URL
```

Require an empty pending list. As the migration owner, grant the existing [application role](BACKEND_DATABASE_SETUP.md#use-separate-postgresql-roles) its runtime rights. Replace `shop_app` with your login name.

```sql
GRANT USAGE ON SCHEMA srijika_data, srijika_meta TO shop_app;
GRANT SELECT ON srijika_meta.migrations TO shop_app;
GRANT SELECT, INSERT, UPDATE ON srijika_data.orders TO shop_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON srijika_data.items TO shop_app;
```

Set `DATABASE_URL` to that restricted login on the same database. Run verification before starting the binary. The server never applies migrations.

```sh
node "$cli" backend migrate verify "$api" --target rust
```

## Write directly and read over HTTP

The example host uses three distinct bearer tokens. The private `internal_note` field stays out of all responses.

| Environment variable   | Access                                                                |
| ---------------------- | --------------------------------------------------------------------- |
| `SRIJIKA_EDITOR_TOKEN` | List, read, create, update and cancel orders. Full CRUD on items.     |
| `SRIJIKA_READER_TOKEN` | List and read orders and items                                        |
| `SRIJIKA_SCOPED_TOKEN` | Read only `id` and `note` for orders whose note equals `Beta updated` |

The token checks and note filter are for the example only. Before deploying, use your own identity provider and scope access by a trusted identifier such as a tenant ID. The shipping helper performs a local calculation. The generator supports canonical routes and [managed aliases](BACKEND_RUST_PERMISSIONS.md#register-a-custom-url). External gateway bindings are unsupported.

The [direct adapter](../examples/rust-postgres/src/direct.rs) accepts one JSON request per line and returns a `{status, body}` envelope. Use lowercase header names. The [HTTP adapter](../examples/rust-postgres/src/http.rs) expects `Content-Type: application/json` on POST and PATCH. Keep each direct request or HTTP body within 1 MiB.

Only POST and PATCH supply JSON operation input. On GET and DELETE, both Rust adapters pass `null` to authentication (`request.body`) and policy (`call.input`) even if a direct caller supplies a body.

This Python 3 client generates disposable tokens, creates an order through `--direct` and starts a fresh server on an available loopback port. It reads the printed origin and checks the projected fields and ID.

```sh
python3 - "$bin" <<'PY'
import json, os, secrets, subprocess, sys, urllib.request

env = {"DATABASE_URL": os.environ["DATABASE_URL"], "PATH": ""}
for role in ("EDITOR", "READER", "SCOPED"):
    env["SRIJIKA_" + role + "_TOKEN"] = secrets.token_hex(32)
def headers(role):
    return {"authorization": "Bearer " + env["SRIJIKA_" + role + "_TOKEN"]}

request = {"method": "POST", "path": "/api/orders",
           "headers": headers("EDITOR"), "body": {"note": "Beta updated"}}
raw = subprocess.check_output([sys.argv[1], "--direct"], env=env, text=True,
                              input=json.dumps(request) + "\n")
created = json.loads(raw)
assert created["status"] == 201
row = created["body"]["data"]
assert "internal_note" not in row
with subprocess.Popen([sys.argv[1], "--port", "0"], env=env,
                      text=True, stdout=subprocess.PIPE) as server:
    try:
        origin = server.stdout.readline().strip()
        url = origin + "/api/orders?sort=note&limit=1"
        scoped = urllib.request.Request(url, headers=headers("SCOPED"))
        with urllib.request.urlopen(scoped, timeout=5) as response:
            assert json.load(response)["data"] == [{"id": row["id"], "note": "Beta updated"}]
        print("Read the same order after restart.")
    finally:
        server.terminate()
PY
```

## Debug an operation

1. Check the method, path and operation in the declaration. Orders enables list, read, create, update and cancel. An Orders DELETE returns 404. An authorized Items DELETE returns 204 with an empty HTTP body or `body: null` in direct mode.
2. Repeat the request in direct mode with the same credentials. A 403 means the operation was denied. Check the shared actor and policy callbacks. A permitted read outside the row scope returns 404. A list omits rows outside that scope.
3. For 400, check the field type, filter, sorting and page bounds. Try `GET /api/orders?filter.note=Beta%20updated&limit=1&offset=0` as the reader. A private filter or a limit over 100 is invalid.
4. A duplicate note conflicts with the unique constraint and returns 409. Re-read the order to confirm a failed update left it unchanged. Use a fresh database to repeat the example.
5. Cancel through `POST /api/orders/:id/cancel` with a required integer `grams`. The action receives the transaction, the call, the locked row and the typed `Action_cancel` input. Two calls with `{"grams":100}` should leave one cancellation and 110 shipping cents. A negative weight on an active order returns 502. Re-read it to confirm the intermediate `cancelling` update rolled back. A database rollback cannot undo external side effects.
6. For 503 or 504, check the host's request limit, [pool sizing and transaction deadlines](BACKEND_RUST_POSTGRES.md#configure-the-pool). Verify the outcome before retrying a timed-out write.
