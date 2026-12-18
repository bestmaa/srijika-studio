# Build an independent Python adapter

This starter is a separate Python package. [Direct](src/order_adapter/direct.py) forwards a request without a router. [SignalHost](src/order_adapter/signals.py) sends the same request over a private Blinker signal. Both use only the public API described in the [Python adapter guide](../../docs/BACKEND_PYTHON_ADAPTERS.md).

## Generate a test service

Use Bash at the repository root, [workspace build tools](../../docs/DEVELOPMENT.md), Python 3.11 or newer, pip and venv. The first install downloads pinned build dependencies and Blinker. Keep one shell open. The example credential and memory provider are for disposable data only.

```sh
pnpm cli:build
cli="$PWD/packages/cli/dist/cli.mjs"
work="$(mktemp -d)"
api="$work/api"
mkdir "$api"
cp -R examples/python-orders/src examples/python-orders/srijika.bindings.json "$api/"
node "$cli" backend generate "$api" --generator python --json > "$work/plan.json"
cat "$work/plan.json"
```

Review the destination and changes. Stop on conflicts. Apply the reviewed plan, then copy both packages outside the repository. Packaging in a copy keeps build metadata out of generated files.

```sh
plan="$(node -p 'require(process.argv[1]).planId' "$work/plan.json")"
node "$cli" backend generate "$api" --generator python --apply "$plan"
cp -R "$api/.srijika/generated/backend/python" "$work/service"
cp -R examples/python-adapter "$work/adapter"
cd "$work"
python3 -m venv env
py="$work/env/bin/python"
"$py" -m pip install --only-binary=:all: setuptools==80.10.2 wheel==0.46.3 packaging==26.0 blinker==1.9.0
"$py" -m pip wheel --no-index --no-build-isolation --no-deps --wheel-dir wheels ./service ./adapter
"$py" -m pip install --no-index --find-links wheels 'srijika-example-adapter[signals]==0.1.0'
"$py" -m pip check
```

The direct host works without Blinker. To build only that variant omit Blinker from the first install and remove `[signals]` from the second.

## Run the same suite on both hosts

```sh
"$py" -I - <<'PY'
import asyncio
from order_adapter import Direct
from order_adapter.signals import SignalHost
from srijika_service.adapter_test import run_adapter_conformance

async def main():
    for host in (Direct(), SignalHost()):
        checks = await run_adapter_conformance(host, host.send)
        print(type(host).__name__, checks)

asyncio.run(main())
PY
```

Each host should pass 11 checks, including authorization, cancellation and rollback. For the direct-only variant remove the signal import and use `(Direct(),)`.

## Call a generated operation

This uses the local project's handwritten bindings. Keep them on the application import path when deploying `create_service()`. A provider using [explicit bindings](../../docs/BACKEND_PYTHON_ADAPTERS.md#register-your-own-bindings) can run without that source tree.

```sh
"$py" -I - "$api/src" <<'PY'
import sys
sys.path.insert(0, sys.argv[1])
from order_adapter import Direct
from srijika_service import Request, create_service
from srijika_service.adapter import sync_running

host = Direct()
with sync_running(create_service(), host):
    reply = host.send_sync(Request(
        "POST", "/api/orders", {"authorization": "Bearer demo"}, {"note": "Lunch"}
    ))
    assert reply.status == 201
    print(reply.body)
PY
```

The body includes a UUID and `note`. It omits `internal_note`. Exit the context to close the host. Keep the generated service wheel private to the matching application.
