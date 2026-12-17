# Mount a Python API in a WSGI application

Use `srijika_service.wsgi` when a synchronous Python application needs to serve managed operations alongside its existing pages. The adapter uses the Python 3.11+ standard library. Flask and Django are optional. Authentication, policies, transactions and operation handlers still belong to the service.

## Run the Orders example

Start with the [Python Orders project](../examples/python-orders). From a checkout with [development dependencies](DEVELOPMENT.md) installed, use Bash to copy the example and preview the server package.

```sh
set -eu
pnpm cli:build
cli="$PWD/packages/cli/dist/cli.mjs"
work="$(mktemp -d)"
api="$work/api"
mkdir "$api"
cp -R examples/python-orders/src examples/python-orders/srijika.bindings.json "$api/"
node "$cli" backend generate "$api" --generator python --json > "$work/plan.json"
cat "$work/plan.json"
```

After reviewing the plan, apply it and start a local server. This example uses a demonstration credential and process-local rows. Use disposable data and keep the listener on loopback.

```sh
plan="$(node -p 'require(process.argv[1]).planId' "$work/plan.json")"
node "$cli" backend generate "$api" --generator python --apply "$plan" --json
python3 -I -S -B - "$api" <<'PY'
from pathlib import Path
import sys
from wsgiref.simple_server import make_server

root = Path(sys.argv[1])
sys.path[:0] = [str(root / ".srijika/generated/backend/python"), str(root / "src")]
from srijika_service import create_service
from srijika_service.wsgi import wsgi

with wsgi(create_service(), prefix="/desk", concurrency=16) as app:
    with make_server("127.0.0.1", 3040, app) as server:
        server.serve_forever()
PY
```

From another terminal, create and list an order.

```sh
curl -i http://127.0.0.1:3040/desk/api/orders \
  -H 'Authorization: Bearer demo' -H 'Content-Type: application/json' \
  --data '{"note":"Lunch"}'
curl -i -H 'Authorization: Bearer demo' \
  'http://127.0.0.1:3040/desk/api/orders?filter.note=Lunch'
```

Expect 201 followed by 200. A request without access gets 403. The external prefix leaves the operation's canonical `/api/orders` route and `staff` policy unchanged. Press Ctrl+C to exit the local server.

## Add the API to Flask or Django

Open the adapter once per worker after loading the service. Keep the context open while the server accepts requests. Use exactly one mount point.

- If the host forwards the complete `PATH_INFO`, set `prefix="/desk"` as above.
- If middleware moves `/desk` into `SCRIPT_NAME`, use the default empty prefix. The [Flask integration](../examples/python-wsgi/flask_mount.py) wraps the existing application in Werkzeug's `DispatcherMiddleware`. Its original pages remain available. The managed API receives `/api/orders` in `PATH_INFO`.

For an existing Flask app named `storefront`, make `flask_mount.py` importable and pass the combined application to the server.

```python
from flask_mount import mounted
from srijika_service import create_service

with mounted(storefront, create_service()) as combined:
    serve(combined)
```

Here `serve` represents the host's blocking server entry point. For a worker manager, open the context after forking and close it on worker shutdown. A Django project can use `get_wsgi_application()` as the fallback callable in `DispatcherMiddleware(existing, {"/desk": api})`. Any WSGI dispatcher that preserves that environment contract can replace Werkzeug. Framework middleware inside the fallback application only handles its own requests. Apply shared middleware outside the dispatcher where appropriate and keep managed route policies active.

The generated client resolves absolute API paths. To add a prefix, supply a fetch function when constructing the client. Preserve its query, method, credentials and body.

```ts
const client = createClient({
  baseUrl: location.origin,
  fetch(input, init) {
    const url = new URL(input instanceof Request ? input.url : input);
    url.pathname = '/desk' + url.pathname;
    return fetch(url, init);
  },
});
```

## Deployment boundaries

- The adapter admits 64 concurrent requests by default. Choose `concurrency` from 1 to 1024 per instance and size worker threads and storage connections separately. Saturated or closed instances return 503. Closing stops admission and waits for accepted work. Configure read timeouts and graceful shutdown in the host. Use durable shared storage across processes.
- Send JSON objects on POST and PATCH. The limit is 1 MiB. Supply a valid byte length, or use a server that decodes the request and explicitly sets `wsgi.input_terminated`. GET and DELETE take no body. Invalid input returns 400, oversized bodies 413 and unsupported media types 415. A successful delete returns 204 with no body.
- WSGI may fold headers and decode URLs before application code sees them. Reject ambiguous credentials, encoded separators and conflicting message lengths at the HTTP server or proxy. Forward `Authorization`, cookies and the original query string. A disconnect can occur after a commit. Confirm the operation result before retrying a write.
- Use synchronous callbacks and a thread-safe repository. The adapter rejects async-only bindings at startup. It supplies no extra host capabilities. Declaring an unmet `required` capability fails before serving. Use an asynchronous host for coroutine-based handlers or disconnect-aware cancellation. Use a custom adapter for non-HTTP transports, streaming or a different host lifecycle.

## Verify both hosts

The first three tests cover optional installation, startup and cleanup, and a threaded loopback server. Add Flask in a private directory to run the fourth test. Both servers use the same generated client, paths, permissions and action inputs.

```sh
export SRIJIKA_TEST_PYTHON=python3
export SRIJIKA_TEST_FLASK="$(mktemp -d)"
python3 -I -B -m pip --isolated --disable-pip-version-check install \
  --no-compile --only-binary=:all: --target "$SRIJIKA_TEST_FLASK" Flask==3.1.3
pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts \
  test/backend-python-wsgi.test.ts
```
