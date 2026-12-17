# Connect a Python host or provider

A Python application can keep its framework, validation libraries, identity provider and database client. For existing code that only needs ownership and dependency checks, run `srijika backend check . --target python --architecture-only`. It does not install Python packages, generate a service or require an adapter.

For managed operations, generate a Python service and plug a host into its dispatcher. Start with the [standalone package and wheel exercise](../examples/python-adapter/README.md). It uses Python 3.11+, a local Orders project and two hosts. The generated service and direct host require only the Python standard library at runtime. The second host adds Blinker through a package extra.

## Choose a public entry point

| Import                         | Purpose                                                                                               |
| ------------------------------ | ----------------------------------------------------------------------------------------------------- |
| `srijika_service`              | `ROUTES`, `create_service()`, `Request`, `Reply`, `Call`, `Row`, `Failure`, `Repository`              |
| `srijika_service.adapter`      | `VERSION`, `Adapter`, `SyncAdapter`, `Application`, `bind`, `running`, `sync_running`, `AdapterError` |
| `srijika_service.adapter_test` | `run_adapter_conformance(host, send)` for a fresh disposable host                                     |

Call `create_service()` when your application ships the generated package with its own binding modules. The factory imports those modules at call time. Use `bind` for a separately installed provider. Keep provider imports in the host package so changing the host leaves the resource contract, OpenAPI, generated client and hooks intact.

## Run without a router

```python
from srijika_service import Request, create_service
from srijika_service.adapter import sync_running

with sync_running(create_service()) as app:
    denied = app.dispatch_sync(Request("GET", "/api/orders"))
    assert denied.status == 403
```

An async application uses `async with running(service, host) as app` and `await app.dispatch(request)`. Both paths resolve the operation by method and path, authenticate, enforce its policy, validate input, open the repository transaction and project public fields. Preserve the original path including the query string and pass decoded JSON as the body. Reject ambiguous credential headers before converting them to a mapping. Send the returned status and body unchanged. A 204 reply has no content.

## Register your own bindings

The Orders schema declares a custom `cancel` action alongside CRUD. The following stand-in shows the shapes of an asynchronous policy and action. Replace the demo credential with a real verifier before deploying.

```python
from srijika_service import ROUTES, Call, Failure, Request, Row
from srijika_service.adapter import bind

def identify(request: Request) -> str:
    return "staff" if request.headers.get("authorization") == "Bearer demo" else ""

async def staff(call: Call) -> bool:
    return call.principal == "staff"

async def cancel(call: Call, row: Row) -> Row:
    if row["paid"]:
        raise Failure(409)
    row["internal_note"] = call.input["reason"]
    row["note"] = "Cancelled"
    return row

service = bind(ROUTES, identify, {"staff": staff}, {"orders.cancel": cancel})
```

Pass `service` to `running`. Bind a callable for every named policy and custom action. A missing or incompatible callback, duplicate method and path, or inconsistent action name raises `AdapterError` before startup. The policy gets a preview of submitted input before validation. The action gets validated input and a private row. An extra validator may reject a value with `Failure(400)`. Keep endpoints outside the managed contract in your host and implement their access rules explicitly.

To integrate another database, pass `repository=` to either factory. A synchronous `Repository.transaction(resource)` context manager must yield an isolated dictionary of complete rows indexed by ID. Commit only after a normal exit and propagate exceptions after rollback. Keep absence of an optional field distinct from an explicit null on input. Stored rows include private fields and use `None` for empty optional values. The included memory provider is process-local and loses data at exit.

## Implement the lifecycle

1. Implement the structural `Adapter` protocol with `version = VERSION` (currently 1) and `capabilities: frozenset[str]`. Start empty. Only declare capabilities you actually implement. Supported labels are `sessions`, `storage`, `queues`, `cache` and `gateways`. A declaration alone supplies no provider or permission.
2. Use `running(service, host, required=frozenset({"sessions"}))` when a host must support sessions. An incompatible version, unknown capability or missing requirement prevents `start`. If discovery fails before startup, allocate nothing. In `start(application)`, attach listeners to the application and use its read-only `routes` for registration. Forward all managed requests through the application.
3. Use `SyncAdapter` and `sync_running` for synchronous host threads. Use `running` for sync or async hosts. Native coroutine functions are detected at binding time. Set `async_only=True` on `bind` for wrappers that return awaitables dynamically. Avoid blocking the event loop or calling back into the same locked repository.
4. On disconnect or timeout cancel and await the dispatch task. The application signals cancellation, interrupts an active awaitable and waits for transaction cleanup. Synchronous callbacks run on a worker thread during async dispatch and must bound their own blocking I/O. Cancellation observed before commit rolls back the pending change. It cannot undo a commit already in progress or side effects sent outside the transaction.
5. On context exit the application stops admitting calls, signals pending work and drains it. Release listeners and subscriptions in `close()`, including after partial startup. New requests to a closed application receive 503. Use a fresh context for a restart.

## Verify a package before shipping

Follow the [wheel instructions](../examples/python-adapter/README.md) to test a host outside the source tree. Pass its real async request entry point as `send`. The public suite checks registration, denial, bad input, creation, private projection, the custom operation, cancellation, rollback, cleanup and shutdown. Add tests for your own declared capabilities and backend-specific failure modes.

From the repository root, run the integration test with an isolated venv and the pinned optional dependency. The test also verifies that a record created through one host is readable through the other under the same service, and that the public artifact revision stays unchanged.

```sh
SRIJIKA_TEST_PYTHON=python3 SRIJIKA_TEST_PYTHON_ADAPTER=1 \
  pnpm --dir packages/developer-engine exec vitest run --config vitest.config.ts test/backend-python-adapter.test.ts
```

Omit `SRIJIKA_TEST_PYTHON_ADAPTER` for offline checks without a wheel build.
