# Choose Python for a new or existing API

Use [CLI 0.13.0](BACKEND_PATHS.md#install-the-candidate) or a [source build](DEVELOPMENT.md) that lists Python in `srijika backend workspace options`. TypeScript and Hono remain the defaults. Python 3.11 or newer runs the API. Node.js is needed for the CLI and optional Next.js apps. Nothing installs Python packages during project creation.

## Choose the smallest profile

| Goal                                                            | Choice                                    | Dependencies for local SQLite       |
| --------------------------------------------------------------- | ----------------------------------------- | ----------------------------------- |
| Check an existing library or start with only project boundaries | `--mode architecture-only`                | No database or adapter              |
| Call generated operations inside a process                      | `--adapter none`                          | Standard library                    |
| Register your own synchronous host                              | `--adapter custom`                        | Standard library                    |
| Run an asynchronous API                                         | `--adapter asgi` or the default `starter` | Uvicorn                             |
| Run a synchronous API                                           | `--adapter wsgi`                          | Standard library development server |
| Mount the operations in FastAPI                                 | `--adapter fastapi`                       | FastAPI and Uvicorn                 |

Choose `managed` for Orders CRUD. Choose `hybrid` for CRUD plus an editable cancel operation. Both use Python declarations and canonical routes, with a [shared typed frontend client](BACKEND_PUBLIC_API.md) in `packages/api-client`. The service has no dependency on a particular ORM. [PostgreSQL](BACKEND_PYTHON_POSTGRES.md) adds Psycopg and its pool to the selected dependencies.

For an existing application, run the read-only command below with its directory. It checks the [28-line budget and ownership](BACKEND_PYTHON_ARCHITECTURE.md) without importing the app.

```sh
srijika backend check ./existing-api --architecture-only --target python
```

## Create a workspace

From a checkout in Bash, run these in the same shell. For interactive selection, use `node "$cli" backend workspace create "$work/guided" --interactive` and select `python`. Architecture-only setup stops after mode selection.

```sh
set -eu
pnpm cli:build
cli="$PWD/packages/cli/dist/cli.mjs"
work="$(mktemp -d)"
node "$cli" backend workspace create "$work/layout" --target python --mode architecture-only
python3 -B "$work/layout/apps/api/src/main.py"
node "$cli" backend workspace create "$work/jobs" --target python --adapter none
node "$cli" backend workspace create "$work/host" --target python --adapter custom
node "$cli" backend workspace create "$work/api" --target python --adapter asgi
node "$cli" backend workspace create "$work/fast" --target python --adapter fastapi --database postgres
node "$cli" backend workspace create "$work/shop" --target python --mode hybrid \
  --adapter wsgi --database sqlite --apps admin,storefront --dry-run
```

Review the SQL before repeating the last command without `--dry-run`. The preview leaves the destination untouched. A saved selection replays the choices in a new directory without copying secrets, databases or local edits.

```sh
node "$cli" backend workspace create "$work/shop" --target python --mode hybrid \
  --adapter wsgi --database sqlite --apps admin,storefront
node "$cli" backend workspace create "$work/replay" --config "$work/shop/srijika.backend.json"
```

## Run the API or worker

Pick one generated workspace. These commands use `shop`. Use `jobs` or `host` for the worker. The generated API root is `apps/api`. Keep the Python path scoped to the selected project.

```sh
cd "$work/shop"
python3 -m venv .venv
. .venv/bin/activate
if test -f apps/api/requirements.txt; then python -m pip install -r apps/api/requirements.txt; fi
export PYTHONPATH="$PWD/apps/api/src:$PWD/apps/api/.srijika/generated/backend/python"
node "$cli" backend check apps/api --target python --architecture-only
node "$cli" backend migrate plan apps/api --target python --dry-run
```

After reviewing the preview, plan and apply to the disposable local database. PostgreSQL deployments use a migration role in `MIGRATION_DATABASE_URL` and a restricted `DATABASE_URL` at runtime. Keep the migration credential out of the serving process.

```sh
node "$cli" backend migrate plan apps/api --target python
node "$cli" backend migrate apply apps/api
```

- **Worker or custom host**. Set a private `ORDERS_READ_TOKEN` and run `python -B -m worker`. The direct worker calls `service.dispatch`. The custom example registers `Host.start` and `Host.close` with [the adapter lifecycle](BACKEND_PYTHON_ADAPTERS.md). Both should report 200. Neither opens a listener.
- **HTTP without admin**. Run `python -B -m server`. The default custom identity provider reads separate `ORDERS_READ_TOKEN` and `ORDERS_EDIT_TOKEN` secrets. Send one as a bearer token from a trusted client. Requests with no matching token are denied.
- **Independent frontend**. Select an HTTP profile with `--apps storefront`. In a second shell run `pnpm install` from the workspace, supply the frontend server with `API_ORIGIN` and the read token, then run `pnpm --filter storefront dev --port 3001`. Keep the token on the server. An external frontend can instead import the exported client without joining the workspace.

## Open the optional admin

An HTTP profile with `--apps admin` selects built-in accounts. The following starts the static panel at `http://127.0.0.1:3000/admin` on the same origin as the API.

```sh
node "$cli" backend admin build . --out admin-dist
export SRIJIKA_ADMIN_DIST="$PWD/admin-dist"
export SRIJIKA_LOCAL_HTTP=1
python -B -m server
```

First setup requires a private POSIX filesystem. Use Linux, macOS or WSL. Read `apps/api/.srijika/owner-setup.txt` privately when prompted, create the owner and save the recovery key. Use [roles and permissions](BACKEND_PYTHON_ROLES.md) to grant staff access. See [identity and recovery](BACKEND_PYTHON_IDENTITY.md) and [module installation](BACKEND_PYTHON_MODULES.md).

Set `SRIJIKA_ADMIN_ENABLED=false` and restart to disable the static panel and setup. To serve a hosted Next.js admin separately, leave `SRIJIKA_ADMIN_DIST` unset. When using existing accounts headlessly, select `--auth builtin` without `--apps admin`. That mode does not provision an owner on an empty database.

The local servers bind loopback. `SRIJIKA_PORT=0` selects a free port and prints its origin. Use `SRIJIKA_LOCAL_HTTP=1` only for local HTTP. Behind HTTPS, unset it and set `SRIJIKA_ORIGIN` to the exact public origin. For production, select an [ASGI](BACKEND_PYTHON_ASGI.md) or [WSGI](BACKEND_PYTHON_WSGI.md) server and keep the repository context alive until requests drain. The WSGI starter uses the development server from the standard library. ASGI and FastAPI require lifespan support. FastAPI mounts the managed dispatcher, checks the exported OpenAPI digest and leaves interactive schema routes disabled.

## Regenerate and transfer

On a fresh checkout or after model changes, preview `srijika backend generate apps/api --generator python --dry-run` and apply the reviewed ID with `--apply <planId>`. Refresh the public contract with `srijika backend export apps/api --target python` and copy the reviewed output into `packages/api-client`, preserving its package manifest. Review new migrations before serving.

Use one process with SQLite. To [transfer to PostgreSQL](BACKEND_PYTHON_SQLITE.md), stop all writers, back up the source and set the two role URLs for an empty destination. Review `srijika backend promote apps/api --target python --dry-run`, then apply `--review <reviewId>`. Install the PostgreSQL packages from the workspace README before restart. The host reads the current database selection at startup. Verify rows and permissions before reopening traffic.

## Check the profiles

```sh
SRIJIKA_TEST_PYTHON=python3 pnpm --filter @srijika/cli exec vitest run \
  --config vitest.config.ts test/backend-workspace-create.test.ts test/workspace-python.test.ts
```

For the optional HTTP and external-library checks, install the [FastAPI example dependencies](../examples/python-fastapi/requirements.txt) in a fresh isolated directory with `python3 -m pip install --target "$work/extras" -r examples/python-fastapi/requirements.txt` and set `SRIJIKA_TEST_FASTAPI="$work/extras"` for the same test command.
