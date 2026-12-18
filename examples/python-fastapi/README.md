# Serve the Python Orders API with FastAPI

Select this starter when you want a FastAPI application around the [generated Python service](../../docs/BACKEND_PYTHON_SERVICE.md). Only the host environment needs FastAPI, Pydantic and Uvicorn. The example uses process-local memory and a demo bearer token. Keep it on loopback and replace those bindings before deployment.

## Select the starter

Use Python 3.11 or later. Follow [Run Orders locally](../../docs/BACKEND_PYTHON_SERVICE.md#run-orders-locally) through the reviewed generate and apply steps. Continue in that Bash session at the repository root with `cli`, `work`, `api` and `output` set. For an existing project, point `api` at the API root and `output` at its generated `.srijika/generated/backend/python` directory. Use an empty host directory.

```sh
node "$cli" backend export "$api" --target python --json > "$work/export.json"
contracts="$(node -p 'require(process.argv[1]).directory' "$work/export.json")"
host="$work/host"
mkdir "$host"
cp examples/python-fastapi/*.py examples/python-fastapi/requirements.txt "$host/"
cp "$api/$contracts/openapi.json" "$host/openapi.json"
python3 -m venv "$work/fastapi"
python="$work/fastapi/bin/python"
"$python" -m pip install -r "$host/requirements.txt"
PYTHONPATH="$output:$api/src" "$python" -B -m uvicorn serve_orders:build \
  --factory --app-dir "$host" --host 127.0.0.1 --port 3040 --lifespan on
```

In another terminal, check a denial and a successful write.

```sh
curl -i http://127.0.0.1:3040/api/orders
curl -i http://127.0.0.1:3040/api/orders \
  -H 'Authorization: Bearer demo' -H 'Content-Type: application/json' \
  -d '{"note":"Lunch","amount":1200}'
```

Expect 403 followed by 201. Use the same generated client and base URL as the plain host. For a different service, adapt `serve_orders.build` to construct its service and provide its exported schema.

## Keep one contract

`starter.make_app` mounts the public `Asgi` adapter at the root. FastAPI lifespan starts and drains it. The adapter translates raw HTTP messages into managed requests. This avoids a second model conversion that could coerce a string to a boolean or turn an omitted PATCH field into an explicit null. A missing required field still returns 400. Policies and private-field projection run inside the service on each call.

`app.openapi()` reads the exported document. The factory compares its exact bytes with the generated SHA-256 and checks the active routes, including their policies. A stale file, a reformatted copy or changed routes prevent startup. After changing a resource, regenerate the service and export again, then deploy them together.

The HTTP schema, Swagger UI and ReDoc are disabled by default. Set `publish_schema=True` in the `make_app` call only if the whole public contract may be published at `GET /openapi.json`. This endpoint is anonymous. It describes all exported operations, including ones that require authorization.

## Replace or remove FastAPI

Stop the process. Leave the generator output, resources, actions, migrations and client unchanged. Select another ASGI server with `Asgi(create_service())` and lifespan support, or implement a custom host with the public `srijika_service.adapter.running` context and `await app.dispatch(request)`. Keep unrelated libraries in your host environment or in the handwritten bindings that use them. The example also runs directly with no site packages.

```sh
PYTHONPATH="$output" python3 -B -S "$api/src/main.py"
```

The fresh process starts with an empty store. Expect 201 and a list containing the new order. The `host` directory and FastAPI environment are now optional.

## Verify both profiles

Run from the repository root with the workspace dependencies installed. Use a fresh directory for the optional packages.

```sh
deps="$(mktemp -d)"
python3 -m pip install --target "$deps" -r examples/python-fastapi/requirements.txt
SRIJIKA_TEST_PYTHON=python3 SRIJIKA_TEST_FASTAPI="$deps" \
  pnpm --filter @srijika/developer-engine exec vitest run \
  --config vitest.config.ts test/backend-python-fastapi.test.ts
```

The suite builds separate projects, compares responses with and without the starter, rejects mismatched routes and schema fields, then removes the host and repeats the plain run. Omit `SRIJIKA_TEST_FASTAPI` for the framework-free checks alone.
