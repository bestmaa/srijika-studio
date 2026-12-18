# Run Python checks, APIs and workers

Already have an application? Start with its source directory. For a new API, try the Orders example below. It uses SQLite and runs without FastAPI. You can replace the HTTP host while keeping the same data, policies, action and frontend client.

## Choose a path

Use Node.js 22.23.4 or newer for the CLI. For local examples, use Python 3.11+ with SQLite 3.37+, virtual environments, pip and a Bash shell on Linux or WSL. The CLI reads Python source and builds a Python package. The running API uses Python. A separate Next.js dashboard needs its own Node.js process.

| Goal                                       | Choice                                              | Required for these examples                                                          | Boundary                                                                         |
| ------------------------------------------ | --------------------------------------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| Check an existing package with any library | [Architecture only](BACKEND_PYTHON_ARCHITECTURE.md) | CLI only                                                                             | Static ownership and dependencies. No route or database management.              |
| Call a managed operation inside a process  | `--adapter none`                                    | Python standard library                                                              | Direct dispatch, no listener.                                                    |
| Keep your own library or host              | [Custom adapter](BACKEND_PYTHON_ADAPTERS.md)        | Standard library for the direct host. Blinker 1.9.0 for the optional signal example. | Register the lifecycle and translate requests and replies.                       |
| Try a synchronous server                   | [WSGI](BACKEND_PYTHON_WSGI.md)                      | Python standard library                                                              | The starter server is for development. Async-only hooks need an async host.      |
| Run asynchronous HTTP                      | [ASGI](BACKEND_PYTHON_ASGI.md), `starter` or `asgi` | Uvicorn 0.58.0                                                                       | Enable lifespan. The starter binds loopback.                                     |
| Integrate a FastAPI application            | `--adapter fastapi`                                 | FastAPI 0.168.1 and Uvicorn 0.58.0                                                   | The mount checks the exported OpenAPI digest. Interactive schema routes are off. |
| Keep the main API in another language      | [Independent worker](BACKEND_PYTHON_GATEWAYS.md)    | Python standard library for the sales example                                        | A versioned request and response cross the process boundary.                     |
| Share production data                      | [PostgreSQL](BACKEND_PYTHON_POSTGRES.md)            | Psycopg binary 3.3.10 and psycopg_pool 3.3.4                                         | Use separate migration and runtime roles. PGlite is a TypeScript option.         |

The package rehearsal uses the same service on WSGI, ASGI and FastAPI, with a separate virtual environment per host. It also runs a direct worker, a custom host, adapter checks and an independent sales worker. The recorded Linux run used Node.js 22.23.4, Python 3.14.4 and SQLite 3.46.1. See [Python measurements](BACKEND_PYTHON_BENCHMARKS.md) for tested workload and process limits.

## Install and check an existing package

Use the [0.13.0 candidate](BACKEND_PATHS.md#install-the-candidate) from the matching checkout or [install the same version from npm after publication](BACKEND_PATHS.md#install-from-npm-after-publication). Keep the same shell with `cli` and `work` set. Check that `node "$cli" backend workspace options` lists Python. A CLI with only TypeScript, Rust and Go needs an upgrade.

```sh
mkdir -p "$work/plain/src"
printf '%s\n' 'from invoice_math import invoice' > "$work/plain/src/orders.py"
node "$cli" backend check "$work/plain" --target python --architecture-only --json
```

The report classifies `invoice_math` as external. Try your own package path instead of `"$work/plain"`. The checker reads imports, checks feature ownership and enforces the 28-line limit without importing application code. Dynamic dependencies can require explicit declarations. Keep running your library's own tests. Use [strict type checks](BACKEND_PYTHON_TYPES.md) with Pyright 1.1.414 to check annotations and provider signatures.

## Start Orders without FastAPI

This example uses custom token authentication on loopback. Create an isolated environment without third-party packages, then a hybrid workspace with a cancellation action.

```sh
python3 -m venv --without-pip "$work/plain-env"
plain="$work/plain-env/bin/python"
"$plain" -I -c 'import sqlite3; from importlib.util import find_spec; assert find_spec("fastapi") is None; print(sqlite3.sqlite_version)'
shop="$work/wsgi"
node "$cli" backend workspace create "$shop" --target python --mode hybrid --adapter wsgi --database sqlite
api="$shop/apps/api"
node "$cli" backend check "$api" --architecture-only --target python
node "$cli" backend impact "$shop" --target python --node orders/operation/cancel --direction upstream
node "$cli" backend migrate plan "$api" --target python --dry-run
```

Open `src/features/orders/orders.resource.py` under the API root. Its [static declaration](BACKEND_PYTHON_DECLARATIONS.md) defines public fields, `internal_note` as private and the `reason` input. Follow `orders.cancel` in `srijika.bindings.json` to the editable action. The [impact path](BACKEND_PYTHON_IMPACT.md) connects the operation to the implementation, policy and authentication provider. Use [VS Code](BACKEND_PYTHON_EDITOR.md) or [MCP](BACKEND_PYTHON_MCP.md) to trace a change to its owner and tests.

After checking that the preview only creates the local Orders table, write the plan, review the saved SQL and apply it.

```sh
node "$cli" backend migrate plan "$api" --target python
cat "$api/migrations/srijika/000001/sqlite.sql"
```

```sh
node "$cli" backend migrate apply "$api"
node "$cli" backend migrate inspect "$api"
```

Expect `000001` applied and no pending migration. Keep this generated client for the whole exercise. The temporary token belongs only to the test server and the local Node.js client. Never ship it to the browser.

```sh
umask 077
"$plain" -I -c 'import secrets; print(secrets.token_hex(32))' > "$work/editor-token"
cat > "$shop/check.mjs" <<'JS'
import { createClient } from './packages/api-client/client.mjs';
const { orders } = createClient({
  baseUrl: process.env.API,
  headers: { authorization: 'Bearer ' + process.env.ORDERS_EDIT_TOKEN },
});
const note = 'Counter order';
const existing = await orders.list({ query: { 'filter.note': note } });
const row = existing.data[0] ?? (await orders.create({ input: { note } })).data;
const { data } = await orders.cancel({ id: row.id, input: { reason: 'Changed order' } });
if (data.status !== 'cancelled' || 'internal_note' in data) throw Error('Unexpected row');
console.log(data.id, data.status, existing.data.length);
JS
export ORDERS_EDIT_TOKEN="$(cat "$work/editor-token")"
modules="$api/src:$api/.srijika/generated/backend/python"
printf 'Second terminal working directory: %s\n' "$shop"
PYTHONPATH="$modules" "$plain" -B -m server
```

In a second terminal, change to the printed directory and run this command. Keep the first terminal open.

```sh
ORDERS_EDIT_TOKEN="$(cat ../editor-token)" API=http://127.0.0.1:3000 node check.mjs
```

Expect an order UUID followed by `cancelled 0`. The action saves a private reason, but the client sees only the public row. A repeat prints the same ID and `cancelled 1`. Stop the first server with Ctrl+C before opening the SQLite file from another process.

## Switch HTTP hosts without rewriting Orders

In the first terminal generate a second workspace with the same choices except for the adapter. This supplies the ASGI listener and application factory. For this headless example, copy only those two modules to a separate directory and put it first on the import path. The resource, binding, `main.py`, cancellation handler, SQLite file and client still belong to the original shop.

```sh
adapter=asgi
other="$work/$adapter"
host="$work/host-$adapter"
node "$cli" backend workspace create "$other" --target python --mode hybrid --adapter "$adapter" --database sqlite
cmp "$shop/packages/api-client/client.mjs" "$other/packages/api-client/client.mjs"
cmp "$shop/packages/api-client/openapi.json" "$other/packages/api-client/openapi.json"
mkdir "$host"
cp "$other/apps/api/src/"{application.py,server.py} "$host/"
python3 -m venv "$work/$adapter-env"
web="$work/$adapter-env/bin/python"
"$web" -m pip install -r "$other/apps/api/requirements.txt"
PYTHONPATH="$host:$modules" "$web" -B -m server
```

Rerun the second-terminal client. Check the same UUID and `cancelled 1`, then stop the server. To test optional FastAPI, repeat the block once with `adapter=fastapi`, then run the client again. This installs FastAPI in its own environment. After stopping, unset the temporary token with `unset ORDERS_EDIT_TOKEN` and rerun `node "$cli" backend migrate plan "$api" --target python --dry-run`. A host change should produce no SQL.

The two-file swap demonstrates a transport change in a disposable workspace. In a maintained project, record the chosen host and dependencies in source control, review the [workspace configuration](BACKEND_PYTHON_WORKSPACE.md) and integrate the transport with the project's own startup code. Keep a single SQLite process. Do not copy the host example over a customized server or an admin mount.

## Bring a library or use a worker

- **Own host.** Create a project with `--adapter custom`. The example registers a synchronous host with `sync_running` in `src/worker.py`. For an asynchronous host use `running` and await dispatch. Connect lifecycle, propagate cancellation, validate the transport and let the service apply its policies. Declaring a capability does not implement it. Run [adapter conformance](BACKEND_PYTHON_ADAPTERS.md) against a fresh instance before routing requests.
- **Direct calls.** Use `--adapter none` to call the same [operations](BACKEND_PYTHON_OPERATIONS.md) without an HTTP port. The worker still needs an authorized principal, a repository and a reviewed migration. The selected host never grants access by itself.
- **Independent process.** Follow [the sales worker walkthrough](BACKEND_PYTHON_GATEWAYS.md). The caller sends a correlation ID, gateway name and typed amounts. The test sends 125 and 75 and checks a correlated gross of 200. Install any analytics library inside the worker environment. The caller keeps its own runtime.

## Add owner access and deploy

For a new site, choose an HTTP adapter with `--apps admin`. Follow [first owner setup](BACKEND_PYTHON_IDENTITY.md) in the browser on a supported private POSIX filesystem. Assign [method and URL grants](BACKEND_PYTHON_ROLES.md) in **Team access**. A list grant is distinct from an individual record read, a write or admin access. Review [optional modules](BACKEND_PYTHON_MODULES.md) before enabling new operations.

Build [static admin assets](BACKEND_STATIC_ADMIN.md) and point `SRIJIKA_ADMIN_DIST` at the output, or host the web application separately. Behind HTTPS set the exact public `SRIJIKA_ORIGIN` and remove local HTTP overrides. To disable the panel and setup, set `SRIJIKA_ADMIN_ENABLED=false` and restart. Headless projects with their own authentication can omit the admin app entirely.

For new PostgreSQL projects, choose `--database postgres`. Review the SQL and keep `MIGRATION_DATABASE_URL` out of the API process. To [move local data](BACKEND_PYTHON_SQLITE.md), stop writers, back up SQLite, review a promotion plan against an empty destination, then verify records, permissions and migration checksums. For a runtime-only switch, require matching clients and unchanged history. Drain requests, switch the upstream and keep the prior host available. The [restaurant rehearsal](BACKEND_PYTHON_RESTAURANT.md) checks in-flight payments, rollback and shared sessions.

## Verify the installed examples

From the checkout with CLI dependencies installed, use Bash with the ASGI and FastAPI environments created above. This runs a fresh package installation outside the checkout. It creates another plain environment and checks that FastAPI is absent there and in the ASGI environment. Supply both optional interpreters to verify the whole matrix.

```sh
export SRIJIKA_TEST_PYTHON=python3
export SRIJIKA_TEST_PYTHON_ASGI="$work/asgi-env/bin/python"
export SRIJIKA_TEST_PYTHON_FASTAPI="$work/fastapi-env/bin/python"
pnpm cli:build
pnpm --filter @srijika/cli exec node --experimental-strip-types test/guide-python-paths.mts
```

For the full set of [TypeScript, Rust and Go quickstarts](BACKEND_PATHS.md), install their documented toolchains and run `SRIJIKA_TEST_PYTHON_GUIDES=1 pnpm test:backend-guides` in that same environment. The default guide test keeps the Python HTTP dependencies optional. The earlier-target rehearsal on Linux checked all 34 profiles, the Hono starter, the independent router and session provider, the upgrade from 0.11.0 and the hybrid Rust and Go actions. These checks use local archives. Confirm a registry release separately before pinning it for deployment.
