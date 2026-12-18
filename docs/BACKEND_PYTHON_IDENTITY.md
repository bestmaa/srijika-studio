# Set up the first owner in Python

Use the existing [static admin](BACKEND_STATIC_ADMIN.md) on the same origin as your Python API. On the first visit, choose the owner username and password in the browser. The server checks a private installation code. There is no shared initial password.

## Choose the sign-in mode

| Intended access                                        | Service to give the host                                                                 |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| First owner, local accounts and sessions               | `with_identity(service, root, origin=origin)`                                            |
| Existing accounts, no setup page or admin capabilities | `with_identity(service, root, origin=origin, admin=False)`                               |
| Independent provider, API only                         | The original `create_service(database)` or [custom bindings](BACKEND_PYTHON_ADAPTERS.md) |

The wrapper returns a separate service. It leaves the original application unchanged. Hiding the panel does not remove sign-in and recovery for existing accounts. To leave out all local routes and session handling, use the original service.

## Prepare the database

Use the same managed identity declarations, migration history and data as your existing API. The eight internal tables are `accounts`, `sessions`, `departments`, `roles`, `memberships`, `permissions`, `activity` and `recoverykeys`. Keep their generic operations empty. The session and account handlers own their writes. A standalone Orders example without these tables cannot run setup.

For a fresh exercise, start in Bash at the repository root with the [development dependencies](DEVELOPMENT.md) and Python 3.11 or newer with scrypt support. Use a private Linux or WSL directory. These steps take the internal declarations from a new built-in workspace. Do this only in the disposable copy.

```sh
set -eu
pnpm cli:build
cli="$PWD/packages/cli/dist/cli.mjs"
work="$(mktemp -d)"
api="$work/api"
cp -R examples/python-orders "$api"
node "$cli" backend workspace create "$work/source" --database postgres --apps admin
for name in accounts sessions departments roles memberships permissions activity recoverykeys; do
  mkdir -p "$api/src/features/$name"
  cp "$work/source/apps/api/src/features/$name/$name.resource.ts" "$api/src/features/$name/"
done
node "$cli" backend init "$api" --database sqlite
node "$cli" backend migrate plan "$api" --target python
node "$cli" backend migrate inspect "$api"
node "$cli" backend generate "$api" --generator python --json > "$work/plan.json"
cat "$work/plan.json"
```

Review the migration and generated file changes. Resolve conflicts before applying. The source workspace above contributes declarations only. This example runs against local SQLite.

```sh
node "$cli" backend migrate apply "$api"
plan="$(node -p 'require(process.argv[1]).planId' "$work/plan.json")"
node "$cli" backend generate "$api" --generator python --apply "$plan"
```

## Connect the service

Keep the database open until the host has drained. For production, use the public HTTPS origin with no trailing slash. Configure a trusted proxy to forward the original Origin header and cookie. The local HTTP exception is restricted to loopback.

The snippet below serves the example API on a loopback port. Mount the [static panel](BACKEND_STATIC_ADMIN.md) and proxy its `/api/` to this listener on the same site. Here the browser opens `http://127.0.0.1:8080/admin`, so the configured origin uses port 8080. The example maps the verified local owner to the Orders policy's staff principal. Replace the example's demonstration bearer provider before deployment.

```sh
python3 -I -B - "$api" <<'PY'
from pathlib import Path
import sys
from wsgiref.simple_server import make_server

root = Path(sys.argv[1]).resolve()
sys.path[:0] = [str(root / ".srijika/generated/backend/python"), str(root / "src")]
from srijika_service import ROUTES, create_service
from srijika_service.identity import with_identity
from srijika_service.sqlite import open_local
from srijika_service.wsgi import wsgi

with open_local(root, ROUTES) as database:
    active = with_identity(
        create_service(database), root, origin="http://127.0.0.1:8080",
        local_http=True, principal=lambda user: "staff",
    )
    with wsgi(active) as handler:
        with make_server("127.0.0.1", 8000, handler) as server:
            server.serve_forever()
PY
```

The standard library server is for this exercise. The [ASGI adapter](BACKEND_PYTHON_ASGI.md) accepts the same service via `Asgi(active)`. Use ASGI for asynchronous bindings. For PostgreSQL-only installations, use [Postgres(root, ROUTES)](BACKEND_PYTHON_POSTGRES.md) instead of `open_local`. A local project follows a [reviewed driver change](BACKEND_PYTHON_SQLITE.md).

By default a verified session maps to the account username. Owner-only access runs before the application's operation policy. For team grants and the admin resource directory, pass an `Access` implementation. The default directory has no management links. An explicit Authorization header on a resource goes to the application provider even if the request also carries a valid local cookie. Local management handlers reject explicit Authorization headers. Never infer a local account from an unverified header.

## First visit and recovery

1. Open the panel. The status request creates `.srijika/owner-setup.txt` under the API root only when there are no accounts. Run the API under the user who owns that private directory. Multiple workers must see the same installation files and database.
2. Read the code privately on the server. Enter it in **Installation code**. Choose a username beginning with a letter and a password of 12 to 256 UTF-16 code units. Submit **Create owner**. One transaction creates the owner and global department, records the action and saves a recovery digest. Only a successful commit consumes the proof. Competing claims receive a conflict.
3. Save the recovery code in a password manager, then continue to sign in. Recovery replaces that code and revokes old sessions. An owner reset also invalidates previous recovery material. Keep a second trusted owner before resetting another owner's password.
4. Sign out on shared devices. A session lasts up to eight hours. Cookies use HttpOnly, SameSite Strict and a root path. Secure is on by default. Store only a token digest in the database. Avoid recording request bodies, cookies, setup files or recovery responses in logs.

For setup the API checks the file owner, mode 0600 and single link on a POSIX filesystem. Keep the directory private and free of symlinks. Windows users can run setup in WSL. If a code fails verification, check the server directory and account state before retrying. After eight failed attempts in five minutes the account is throttled. Unknown usernames share a separate bucket.

## Switch an existing installation

Back up the database. Preserve its exact migration files. Check `backend migrate plan "$api" --target python --dry-run` and `backend migrate inspect "$api"` with the reviewed CLI. A host-only switch should produce no schema changes. Confirm the runtime role can read the ledger, access the application tables and use the identity tables without schema changes. Stop other SQLite processes before opening the file. Keep the browser origin, secure-cookie policy and session store unchanged.

In staging, check that an existing user can access `GET /api/_modules/auth/me` before and after the switch. An inactive account, an expired cookie and a signed-out session must fail. Test recovery on a disposable owner. Check activity records for events without secrets. To roll back a host-only change, drain the new listener, restore the previous host with the same database and repeat the checks.

The [identity tests](../packages/developer-engine/test/backend-python-identity.test.ts) exercise PostgreSQL with TypeScript and Python, SQLite restart, ASGI cancellation and a real Chromium sign-in. On Linux, use a non-root account, a Python environment with the [PostgreSQL dependencies](BACKEND_PYTHON_POSTGRES.md), PostgreSQL server tools and Playwright Chromium.

```sh
cd packages/developer-engine
SRIJIKA_TEST_PYTHON="$(command -v python3)" \
SRIJIKA_TEST_POSTGRES_BIN="$(pg_config --bindir)" \
SRIJIKA_TEST_PYTHON_BROWSER=1 \
pnpm exec vitest run --config vitest.config.ts --maxWorkers=1 test/backend-python-identity.test.ts
```
