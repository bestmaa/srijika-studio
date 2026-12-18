# Generate a Python service

Run an Orders service directly from Python. The example uses six operations, a staff policy and a handwritten cancellation action. The generated package works without a router, a validation library, an ORM or a Node.js process at runtime.

Read the [adapter guide](BACKEND_PYTHON_ADAPTERS.md) to connect your own host, package it independently and run the shared checks.

For row and field scopes, selective CRUD and transactional cancellation, see [Managed operations in Python](BACKEND_PYTHON_OPERATIONS.md).

## Choose dependencies

| Stage                     | Requirements                                                                           |
| ------------------------- | -------------------------------------------------------------------------------------- |
| Build from the repository | [Workspace tools](DEVELOPMENT.md) and a CLI revision that lists `--generator python`   |
| Create a wheel            | Python 3.11 or newer, pip, setuptools 68 or newer and wheel                            |
| Run direct calls          | Python 3.11 or newer, the generated package and your own modules                       |
| Check types               | A [compatible strict checker](BACKEND_PYTHON_TYPES.md) in your development environment |

For asynchronous HTTP servers, follow the [ASGI guide](BACKEND_PYTHON_ASGI.md). It covers the standalone application and mounting it in an existing framework.

For synchronous servers, see [WSGI hosting](BACKEND_PYTHON_WSGI.md) and the Flask and Django integration notes.

The optional [FastAPI starter](../examples/python-fastapi/README.md) uses the same ASGI application. Install its dependencies only when selecting that host.

Start locally with [SQLite and the transfer checklist](BACKEND_PYTHON_SQLITE.md). Use the [PostgreSQL provider](BACKEND_PYTHON_POSTGRES.md) for persistent storage, restricted accounts, transactions and existing databases.

To enable first-owner setup, local sessions and recovery, follow the [identity guide](BACKEND_PYTHON_IDENTITY.md). Then attach [team roles and route grants](BACKEND_PYTHON_ROLES.md) to a managed service.

Call an external worker or expose a Python package through a [typed gateway](BACKEND_PYTHON_GATEWAYS.md). Only declared operations receive gateway access.

Select only the [Python modules](BACKEND_PYTHON_MODULES.md) you need. The installer checks provider bindings before writing files.

## Run Orders locally

Start at the repository root in Bash. Use a disposable copy. The demo accepts a fixed bearer token and keeps all records in process memory. Restarting the example discards the rows. Use real authentication and persistent storage before deployment.

```sh
set -eu
pnpm cli:build
cli="$PWD/packages/cli/dist/cli.mjs"
work="$(mktemp -d)"
api="$work/orders"
cp -R examples/python-orders "$api"
node "$cli" backend check "$api" --target python --architecture-only
node "$cli" backend bindings "$api" --target python --json
node "$cli" backend generate "$api" --generator python --json > "$work/plan.json"
cat "$work/plan.json"
```

Review every file and its source references. Resolve conflicts before applying. The [reviewed plan](BACKEND_GENERATION.md) guards against changed inputs and local edits. Keep each Python module in `src/` within the [28-line budget](BACKEND_PYTHON_ARCHITECTURE.md). The generator owns only `.srijika/generated/backend/python/`.

```sh
plan="$(node -p 'require(process.argv[1]).planId' "$work/plan.json")"
node "$cli" backend generate "$api" --generator python --apply "$plan"
output="$api/.srijika/generated/backend/python"
checker="$PWD/packages/developer-engine/node_modules/pyright/index.js"
node "$cli" backend types "$api" --target python --checker "$checker"
PYTHONPATH="$output" python3 -B -S "$api/src/main.py"
node "$cli" backend generate "$api" --generator python
```

Expect a 201 response, a list with the same order and an unchanged generation plan. The public `note` is visible. Neither response includes `internal_note`. The `-B` option keeps bytecode out of the generated directory. The `-S` option lets this example run without installed site packages.

## Find the source of a change

- Edit [the declaration](../examples/python-orders/src/features/orders/orders.resource.py) to choose fields and operations. The compiler also accepts [other declaration languages](BACKEND_COMPILER.md). Keep one definition per resource.
- Map each provider, policy and action to an importable function in [the binding manifest](../examples/python-orders/srijika.bindings.json). Use valid Python identifiers for module names and symbols. The source root is `src/`. Generation checks the references without importing your app.
- Replace the [demo identity check](../examples/python-orders/src/shared/access/access.py) with your authentication provider. The authenticator receives a normalized request and returns a string identifier. The policy receives a call and must return a boolean. Denied calls return 403.
- Change [the cancellation action](../examples/python-orders/src/features/orders/operations/cancel/cancel.py) in its feature folder. It receives a call, the complete row and validated input and returns the complete row. A paid order produces a conflict. Throwing `Failure(409)` rolls back the change. Only public fields reach the response.
- Import the generated `srijika_service.contracts` types in your functions. `Row_orders` contains internal fields. `Public_orders` describes a projected response. An omitted optional key differs from a supplied null. Incoming values are checked at runtime even if a caller uses typed objects.

The generated `OPENAPI_SHA256` value identifies the exact bytes of the public `openapi.json` from [backend export](BACKEND_PUBLIC_API.md). Check the digest before serving a schema alongside the service. Re-export after changing a resource. Keep generated server files and private row types off the public site.

The direct factory checks synchronous function signatures at startup. Missing imports and incompatible hooks fail before serving. It accepts canonical managed routes. For relationships or secondary unique constraints, pass a repository that enforces them and declares `constraints = True`. The default in-memory repository rejects those operations before startup. Generation also rejects creates with required read-only fields that lack defaults. Use the project architecture checks independently if you need different storage semantics or your own routing.

## Install a wheel and use a custom entry point

Build a copy of the package so packaging metadata stays outside the generated directory. The wheel contains the service, types, validator and binding imports. Ship your application modules separately and make them importable from a trusted path. Use a fresh environment for each project.

```sh
cp -R "$output" "$work/package"
python3 -m venv "$work/venv"
python="$work/venv/bin/python"
"$python" -m pip wheel --no-deps --wheel-dir "$work/wheels" "$work/package"
"$python" -m pip install --no-index --no-deps "$work"/wheels/*.whl
PYTHONPATH="$api/src" "$python" -B - <<'PY'
from srijika_service import Request, create_service

orders = create_service()
print(orders.dispatch(Request("GET", "/api/orders")).status)
print(orders.dispatch(Request("GET", "/api/orders", {"authorization": "Bearer demo"})).status)
PY
```

Expect 403 and 200. Create the service once per process and reuse it across requests. To select your own storage, implement the public `Repository` protocol and pass it to `create_service(repository)`. A transaction must isolate concurrent changes, commit on normal exit and discard failed writes. Re-run the [type check](BACKEND_PYTHON_TYPES.md) and the contract suite after changing providers.
