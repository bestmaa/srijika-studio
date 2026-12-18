# Run a Python worker alongside an existing backend

[Trace a Python worker, its frontend and affected tests](BACKEND_PYTHON_IMPACT.md) from a single order field.

A restaurant records sales of 3,500 and 6,100 cents. Its TypeScript service commits the order, queues a report and asks a Python worker to add the two amounts. The Python service in the same example also asks a separate HTTP service for a fee. Both use the [same gateway contract](BACKEND_GATEWAYS.md) as the [Rust and Go hosts](BACKEND_NATIVE_GATEWAYS.md).

## Try both directions

Use a [source checkout](DEVELOPMENT.md), the repository Node.js version and Python 3.11 or newer on Linux or WSL. The worker needs only the standard library. The test launches a real TypeScript adapter, runs the generated Python service, starts an HTTP server on loopback and cleans up disposable SQLite files.

```sh
SRIJIKA_TEST_PYTHON="$(command -v python3)" \
  pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts \
  test/backend-python-gateways.test.ts
```

Expect all three checks to run. The worker stays offline during source checks. A rolled-back order produces no job. After an acknowledgement is lost, the same job succeeds on its second attempt with one stored result. The Python caller gets a gross amount of 9,600 and a fee of 96.

## Prepare the worker

Review [the two gateway declarations](../examples/python-gateway/srijika.gateways.json). Only the `orders.summary` action may call `sales` and `fees`. The contract defines the scalar input and output fields, concurrency and timeout for each call. The optional [dependency manifest](../examples/python-gateway/gateways/sales.manifest.json) describes external dependencies without importing Python.

```sh
set -eu
pnpm cli:build
cli="$PWD/packages/cli/dist/cli.mjs"
work="$(mktemp -d)"
api="$work/report"
cp -R examples/python-gateway "$api"
node "$cli" backend check "$api" --target python --architecture-only
node "$cli" backend generate "$api" --generator python --json > "$work/plan.json"
cat "$work/plan.json"
```

Review the plan before applying it. The generator writes `gateways.json` next to the Python package. The standalone worker needs the contract and a copy of the protocol helper. Keep the interpreter path absolute, trusted and free of spaces for the POSIX script header.

```sh
plan="$(node -p 'require(process.argv[1]).planId' "$work/plan.json")"
node "$cli" backend generate "$api" --generator python --apply "$plan"
output="$api/.srijika/generated/backend/python"
python="$(command -v python3)"
mkdir -p "$api/bin/srijika_service"
touch "$api/bin/srijika_service/__init__.py"
cp "$output/srijika_service/_gateway_protocol.py" "$api/bin/srijika_service/gateway.py"
cp "$output/gateways.json" "$api/bin/"
{ printf '#!%s -IBS\n' "$python"; cat "$api/worker.py"; } > "$api/bin/sales"
chmod 700 "$api/bin/sales"
```

The [worker](../examples/python-gateway/worker.py) accepts one UTF-8 JSON request per line. It validates the version, UUID, gateway and exact scalar fields and flushes one reply with the same ID. Keep diagnostics off standard output. The TypeScript caller can reuse the worker. The Python, Rust and Go callers expect one reply followed by EOF and a successful exit within the deadline.

To use a Python analytics package, install its locked dependencies in a dedicated virtual environment. Change the script header to that environment's absolute interpreter path with `-IB` so it can load installed packages. Import the package inside the worker and keep the same typed input and output. Set resource and filesystem permissions on the worker account. A separate process shares the host's OS privileges unless you isolate it further.

## Attach to a TypeScript application

Use your existing API project. Add a custom operation with a [gateway action](../examples/python-gateway/src/features/orders/operations/summary/summary.ts) and bind the reviewed executable through your runtime configuration. The executable must be a regular file under the API root. Use an executable binary on Windows. Keep the portable file free of URLs, credentials and private paths.

```ts
const gateways = {
  sales: { executables: { [process.platform + '-' + process.arch]: 'bin/sales' } },
  fees: { url: 'http://127.0.0.1:8091/fees' },
};
```

Pass `gateways` with the other runtime bindings and advertise the `gateways` capability when using a custom adapter. If the TypeScript application needs only `sales`, omit the `fees` declaration and binding together and regenerate the contract. No Python server is required to run the worker.

## Publish after commit

The example uses a committed order with a null `gross` as a durable outbox entry. Its amounts are immutable and the report is produced once per order. Scan from a **separate transaction after commit** and rescan on restart. The [publisher](../examples/python-gateway/publish.ts) enqueues the order ID only. The [delivery handler](../examples/python-gateway/delivery.ts) calls the same authorized action with the worker's credential. Store that credential outside the queue.

```ts
import { createWorker, openQueue } from '@srijika/cli/queue';
import { publish, type Report } from './publish.ts';
import { deliver } from './delivery.ts';

const jobs = await openQueue<Report>({ path, concurrency: 1, leaseMs: 30_000 });
const worker = createWorker(jobs, deliver(context, authorization), { retryMs: 1000 });
try {
  await publish(context, jobs, Date.now() + 3600_000);
  await worker.runOne();
} finally {
  await worker.stop();
  await jobs.close();
}
```

Here `context` is the running adapter context and `path` is an absolute path in a private directory. Repeat the scan and drain on a schedule. The [queue](BACKEND_QUEUES.md) fences stale leases and allows three claims in this example. Record expired and exhausted jobs for review. A duplicate keeps its original retry budget and deadline.

Delivery is at least once. The action checks the stored total before calling the pure calculation again. When reporting several versions of one order, use an immutable event ID and a dedicated outbox row per version. For external effects, carry that ID to the receiving application and commit its deduplication entry with its effect. The gateway request UUID changes on each attempt.

## Call another service from Python

Start the [sample HTTP endpoint](../examples/python-gateway/fees.py) in a second terminal from the repository root.

```sh
python3 -IBS examples/python-gateway/fees.py
```

In the original shell run the [Python client](../examples/python-gateway/client.py). It uses synthetic local credentials. Stop the sample endpoint after the exercise.

```sh
PYTHONPATH="$output:$api/src" "$python" -B -S "$api/client.py" "$api" http://127.0.0.1:8091/fees
```

The client supplies a `GatewayClient` to `create_service(gateways=client)`. The generated factory checks the exact contract digest and requires bindings for all declared gateways. Use the same argument with `bind` for custom callbacks. The [summary action](../examples/python-gateway/src/features/orders/operations/summary/summary.py) receives `call.gateways` only during the permitted action. Use `call.gateways.call(name, payload)` for synchronous code or `await call.gateways.acall(name, payload)` inside an async hook. Keep the shared client alive for the host lifetime and use `await client.aclose()` to interrupt and drain active calls during asynchronous shutdown.

The Python client sends a single HTTP POST, accepts a bounded response and follows no redirects. Use HTTPS outside local tests. Native workers inherit no application secrets. Each client enforces per-gateway concurrency. Budget total capacity across server processes. Retry through the queue when delivery is safe to repeat.

| Result | Meaning                                                                     |
| ------ | --------------------------------------------------------------------------- |
| 400    | Invalid or oversized input                                                  |
| 403    | Operation lacks permission or its bound action has finished                 |
| 502    | Wrong ID, malformed or oversized output, failed HTTP request or worker exit |
| 503    | Client closed or all slots busy                                             |
| 504    | Deadline reached or operation cancelled                                     |

Use the [contract limits](BACKEND_GATEWAYS.md#declare-the-contract) for every language. Rollback protects managed writes. A remote service may already have performed its work when a timeout occurs. Keep transaction-time calls read-only or side-effect free.
