# Serve Python operations over ASGI

Keep your Python service, permissions and client when you change HTTP servers. Import `srijika_service.asgi.Asgi` at the host boundary. A worker using `create_service().dispatch(...)` can leave all HTTP packages uninstalled.

## Run the Orders example

Use the [repository development tools](DEVELOPMENT.md), a CLI build with the Python generator, Python 3.11 or newer, and a Bash shell. Start in the repository root. The demo uses an in-memory store and a fixed test credential. Bind to loopback and use one worker for this exercise.

```sh
pnpm cli:build
cli="$PWD/packages/cli/dist/cli.mjs"
work="$(mktemp -d)"
api="$work/orders"
cp -R examples/python-orders "$api"
node "$cli" backend generate "$api" --generator python --dry-run --json > "$work/plan.json"
cat "$work/plan.json"
```

Review the paths. Apply that plan to the disposable copy. Node.js is only needed for the CLI steps.

```sh
plan="$(node -p 'require(process.argv[1]).planId' "$work/plan.json")"
node "$cli" backend generate "$api" --generator python --apply "$plan"
python3 -m venv "$work/venv"
. "$work/venv/bin/activate"
python -m pip install -r examples/python-asgi/requirements.txt
export PYTHONPATH="$api/.srijika/generated/backend/python:$api/src"
python -m uvicorn minimal:app --app-dir examples/python-asgi --lifespan on --host 127.0.0.1 --port 8000
```

The [minimal host](../examples/python-asgi/minimal.py) uses `Asgi(create_service(), prefix="/shop")`. Uvicorn serves this application directly. The requirements also install Starlette for the second example. For the minimal example alone install just `uvicorn==0.58.0`.

From a second terminal, check the same route with and without permission.

```sh
url=http://127.0.0.1:8000/shop/api/orders
curl -i "$url"
curl -i -H 'Authorization: Bearer demo' -H 'Content-Type: application/json' \
  --data '{"note":"Table 4"}' "$url"
curl -i -H 'Authorization: Bearer demo' "$url?filter.note=Table%204"
```

Expect a 403, a 201 with a new UUID and a 200 with a filtered page. Restarting the demo clears its data. Keep real authentication in the [owned application](../examples/python-orders) and configure durable storage before deploying.

## Mount in an existing application

Stop the first server. In the same shell, switch to the [Starlette example](../examples/python-asgi/mounted.py).

```sh
python -m uvicorn mounted:app --app-dir examples/python-asgi --lifespan on --host 127.0.0.1 --port 8000
```

Repeat the three requests. Starlette mounts the ASGI application at `/shop` and provides the root path. Leave `prefix` empty on the child. Configure a path in one place so it appears once in the URL. The dispatcher still checks the original `POST /api/orders` permission. A prefix never grants access.

Use one instance per event loop. A standalone host must deliver ASGI lifespan events. A parent that owns startup and shutdown opens the child with `async with orders:` inside its lifespan handler. Requests before startup or during shutdown return 503. Shutdown stops new work and drains accepted calls.

## Choose a different server or adapter

Pass the same callable to any ASGI 3 server that supports lifespan. Keep the service creation and feature bindings unchanged. To replace the HTTP adapter too, use `async with running(create_service()) as app:` from `srijika_service.adapter`. Translate the request to a `Request`, call `await app.dispatch(request)` and translate the `Reply` back to your host. Pass through the exact HTTP method, unmounted path, query, credentials and JSON body. Cancel the dispatch task on disconnect and wait for cleanup. Keep framework objects outside policies and actions.

## Request behavior

- `Asgi(service, concurrency=64, timeout=30)` sets the default in-flight limit and request deadline in seconds. Saturation returns 503. A timeout returns 504 after cancellation cleanup. A separate send timeout bounds response delivery. A synchronous callback can delay cleanup until it returns. Set timeouts on external calls.
- POST and PATCH require a UTF-8 JSON object with `application/json` or an `application/*+json` media type. Invalid JSON, repeated keys and bodies on GET or DELETE return 400. Other media types return 415. Body size is capped at 1 MiB including streamed chunks. The adapter accepts up to 128 headers and 64 KiB of combined names and values. Exceeding these limits returns 413.
- Repeated cookies use the standard semicolon separator. Ordinary repeated headers are comma-separated. The adapter rejects duplicate or comma-combined credentials, origin, host and framing fields. Configure any upstream proxy to preserve the raw path and reject ambiguous credentials before merging fields.
- Unknown paths return 404. Unsupported methods on known paths return 405. Responses use `private, no-store`. Deletes return 204 without a body. The [protocol and generated client tests](../packages/developer-engine/test/backend-python-asgi.test.ts) cover both hosts, cancellation and authorization.
