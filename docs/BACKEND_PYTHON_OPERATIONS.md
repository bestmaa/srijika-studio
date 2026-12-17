# Managed operations in Python

The [Orders operations example](../examples/python-operations/) uses one dispatcher for a direct call, a custom host and HTTP. It exercises the same cancellation contract as the [Orders compatibility suite](BACKEND_ORDERS_COMPATIBILITY.md). The [smaller quickstart](BACKEND_PYTHON_SERVICE.md) uses a different Orders model with a text reason. Keep each example in its own API directory.

## Run a direct call

Use Python 3.11 or newer and a [source checkout](DEVELOPMENT.md). In Bash at the repository root, create a disposable copy and preview the generated package.

```sh
set -eu
pnpm cli:build
cli="$PWD/packages/cli/dist/cli.mjs"
work="$(mktemp -d)"
api="$work/api"
cp -R examples/python-operations "$api"
node "$cli" backend check "$api" --target python --architecture-only
node "$cli" backend bindings "$api" --target python
node "$cli" backend generate "$api" --generator python --json > "$work/plan.json"
cat "$work/plan.json"
```

After reviewing the file list and resolving any conflicts, apply that exact plan.

```sh
plan="$(node -p 'require(process.argv[1]).planId' "$work/plan.json")"
node "$cli" backend generate "$api" --generator python --apply "$plan"
output="$api/.srijika/generated/backend/python"
PYTHONPATH="$output" python3 -B -S "$api/src/main.py"
```

Expect a 201 followed by a 200. The second response shows only the order ID and note. The example accepts fixed demo tokens and stores rows in memory for the process lifetime. Replace those credentials and supply a persistent repository before exposing a listener. This example uses canonical routes, local pricing and an unconstrained note, so it needs no external gateway, secondary unique index or alias.

## Trace an operation

| File under the API root                                                                                                          | Responsibility                                                                                  |
| -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| [src/features/orders/orders.resource.py](../examples/python-operations/src/features/orders/orders.resource.py)                   | Select list, read, create, update and cancel. Delete is absent.                                 |
| [src/features/items/items.resource.py](../examples/python-operations/src/features/items/items.resource.py)                       | Enable delete and validate typed stock, availability and timestamp values.                      |
| [srijika.bindings.json](../examples/python-operations/srijika.bindings.json)                                                     | Bind authentication, reader and editor policies, and `orders.cancel` to named Python functions. |
| [src/shared/access/access.py](../examples/python-operations/src/shared/access/access.py)                                         | Map requests to principals and decide access on each operation.                                 |
| [src/features/orders/operations/cancel/cancel.py](../examples/python-operations/src/features/orders/operations/cancel/cancel.py) | Handle the declared `grams` input against the current order.                                    |
| [cancel/_finish.py](../examples/python-operations/src/features/orders/operations/cancel/_finish.py)                              | Keep completion logic private to this operation.                                                |
| [src/shared/shipping/**init**.py](../examples/python-operations/src/shared/shipping/__init__.py)                                 | Expose the reusable quote function to multiple features.                                        |

Keep each handwritten file within [28 meaningful lines](BACKEND_PYTHON_ARCHITECTURE.md). Rerun generation after changing declarations or bindings. The generated `contracts.py` provides typed rows and action inputs. It includes private data definitions and belongs on the server. Export the [public client](BACKEND_PUBLIC_API.md) separately.

## Limit rows and fields

Return `False` to deny an operation or `True` to allow its declared access. Return a `Scope` to narrow that access. For example, inside the reader policy, select only matching orders for a verified principal.

```python
from srijika_service import Call
from srijika_service.runtime import Scope


def reader(call: Call) -> bool | Scope:
    if call.principal == "scoped" and call.resource == "orders":
        return Scope(where={"note": "Beta updated"}, readable=("id", "note"), writable=())
    return call.principal in ("editor", "reader")
```

- Derive real tenant identifiers from the authenticated principal. The note above is a demonstration. All `where` values must match. Creates receive these values automatically. A conflicting write returns 403. An inaccessible existing row returns 404.
- `None` allows the declared fields and `()` allows none. `readable` also limits filters and sorts. Private fields stay hidden even when listed. `writable` narrows client writes and, when supplied, limits which stored fields an action can change. Deny the operation itself to forbid create, delete or cancel.
- The dispatcher filters rows before sorting and pagination. Try `GET /api/orders?filter.note=Beta%20updated&sort=-note&limit=10&offset=0`. Limits are 1–100 with a default of 25. Equal sort values keep ascending ID order. Check `page.hasMore` before advancing. The row-map implementation scans matching resource data in process for lists. Test larger datasets with your chosen repository.
- Invalid fields return 400. Known fields now receive the shared validation details, such as `Invalid value for note.`, in place of the early prototype's generic error. Unknown inputs, malformed JSON and unexpected server failures never echo input values or exception text. HTTP and direct callers receive the same managed error envelope.

## Write a cancellation once

A call to `POST /api/orders/:id/cancel` with `{"grams":100}` returns a cancellation count of one and 110 shipping cents. The action checks the locked row before calculating a quote. Retrying with a different weight returns the first result. A negative weight simulates a failed quote with 502. The intermediate state is discarded.

Use the supplied row and return a complete typed row. Repositories must isolate writes to a record and roll back on failure. The dispatcher checks identity, row shape and scope again before returning success. A database rollback cannot retract an external charge. Use a durable idempotency key and a transactional outbox for external effects.

## Substitute a validation library

Keep shared input validation at the dispatcher. Add business rules behind a small function in `src/shared/shipping`. For example, to cap package weight, replace the existing quote implementation with this version and install `pydantic>=2,<3` in the application environment. Run without `-S` so Python can load that optional dependency.

```python
from pydantic import BaseModel, Field, ValidationError
from srijika_service import Failure


class Shipment(BaseModel):
    grams: int = Field(strict=True, le=25000)


def quote(grams: int) -> int:
    if grams < 0:
        raise Failure(502)
    try:
        shipment = Shipment(grams=grams)
    except ValidationError:
        raise Failure(400) from None
    return 100 + shipment.grams // 10
```

A different validator can implement the same function. Keep the exception mapping local. Resources, clients, migration history and host selection stay unchanged.

## Verify both entry points

```sh
SRIJIKA_TEST_PYTHON=python3 pnpm --filter @srijika/developer-engine exec vitest run \
  --config vitest.config.ts test/backend-python-operations.test.ts
```

The [suite](../packages/developer-engine/test/backend-python-operations.test.ts) checks typed bindings, [direct and custom adapter scenarios](../packages/developer-engine/test/python-operations.py), concurrent cancellation, restricted projections, a failed commit and rollback. It also runs the shared HTTP contract and generated client on a temporary loopback server. See [Python adapters](BACKEND_PYTHON_ADAPTERS.md) to supply your own host.
