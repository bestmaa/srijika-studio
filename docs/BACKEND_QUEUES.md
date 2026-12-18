# Run background jobs after an order commits

A restaurant marks order 27 ready. The order update and its notification belong in one database transaction. The worker should contact the delivery provider only after that transaction commits. If the transaction rolls back, there is no notification to deliver.

Use `@srijika/cli/queue` from [CLI 0.13.0](BACKEND_PATHS.md#install-the-candidate) for Node.js. The repository includes optional Go and Rust libraries. The editable TypeScript `notifications` module can publish to a queue. Native services can bind their own committed order operations without a JavaScript server.

## Try a durable TypeScript queue

Use a [source checkout](DEVELOPMENT.md) with Node.js 22.23.4 or newer. Build the CLI and make its package available in a temporary directory on Linux or WSL.

```sh
pnpm cli:build
repo="$PWD"
work="$(mktemp -d)"
mkdir -p "$work/node_modules/@srijika"
ln -s "$repo/packages/cli" "$work/node_modules/@srijika/cli"
mkdir -m 700 "$work/private"
cd "$work"
```

Save this as `check.mts`. It uses a synthetic order and records deliveries in memory. The first process submits the same job twice. The second opens the same SQLite file, processes it once and confirms that nothing else is ready.

```ts
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { createWorker, openQueue } from '@srijika/cli/queue';

type Order = { order: string };
const id = 'order-27-ready';
const path = resolve('private/orders.sqlite');
const jobs = await openQueue<Order>({ path, concurrency: 2, leaseMs: 30000 });
try {
  if (process.argv[2] === 'enqueue') {
    const job = { id, payload: { order: '27' }, deadlineMs: Date.now() + 3600000, maxAttempts: 3 };
    await jobs.enqueue(job);
    await jobs.enqueue(job);
    assert.equal(await jobs.status(id), 'pending');
  } else {
    const delivered: string[] = [];
    const worker = createWorker(
      jobs,
      async (job) => {
        delivered.push(job.payload.order);
      },
      { retryMs: 1000 },
    );
    assert(await worker.runOne());
    assert.equal(await worker.runOne(), false);
    await worker.stop();
    assert.equal(await jobs.status(id), 'done');
    assert.deepEqual(delivered, ['27']);
  }
} finally {
  await jobs.close();
}
```

```sh
node --experimental-strip-types check.mts enqueue
node --experimental-strip-types check.mts drain
```

Both commands should exit successfully. Use a fresh directory for another run. A completed ID remains recorded. Omit `path` for an in-memory queue within one process. Use a dedicated private SQLite file at an absolute path for restart recovery. Keep the parent directory private and the file at mode `0600`. Reopen with the same concurrency and lease duration.

## Delivery guarantees

Delivery is **at least once**, subject to deadlines and the attempt budget. If delivery succeeds and the worker exits before acknowledgment, another worker may receive the same job. Pass a stable idempotency key to the destination and persist its result there. A lease token identifies one attempt and changes on redelivery.

| Transition  | Provider behavior                                                                                                                                                               |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Enqueue     | Use a stable business ID and a typed, serializable payload. Repeating the same ID and payload preserves the original schedule. A changed payload for that ID conflicts.         |
| Claim       | One worker takes a pending job. The lease consumes one attempt and a concurrency slot. An idle or saturated queue returns no work.                                              |
| Acknowledge | Complete the current lease only after the effect succeeds. A stale token cannot complete a newer attempt.                                                                       |
| Retry       | Release the lease and wait the configured delay. If the worker disappears, the lease eventually expires and the job becomes eligible again if time and attempts remain.         |
| Finish      | `done` means acknowledged. `exhausted` means the attempt budget ran out. `expired` means the deadline prevents further work. Investigate terminal failures before resubmitting. |

Use a nonblank ID of at most 200 UTF-8 bytes without control characters and keep the encoded JSON payload within 64 KiB. For portability, limit nesting to 32 levels. Supply a future absolute Unix deadline in milliseconds. A positive deadline already reached at submission records an expired job and reserves the ID. Lease and retry durations are also milliseconds. Keep clocks synchronized. Keep secrets in the worker binding and validate payloads crossing process boundaries.

The TypeScript worker runs one claim per `runOne()` call. A resolved handler acknowledges. A rejected handler schedules a retry. A `true` result means the handler ran, including an attempt that requested a retry. A `false` result means no work was taken. Sleep between idle polls and bound parallel calls. Handle provider errors separately. Honor the handler's abort signal and set I/O deadlines shorter than the lease. On shutdown, stop polling, await `worker.stop()` to drain active calls, then close the queue. Cancellation cannot undo an external effect.

## Connect notifications

In a TypeScript workspace, preview `srijika add notifications --app api --dry-run --json` with the source CLI. Apply the reviewed module plan with `--plan-id` and review [database setup](BACKEND_DATABASE_SETUP.md) separately. For an existing installation, merge local edits before upgrading the module to version 2. Existing inbox, preference and delivery routes remain available.

1. A caller with global `notifications.send` posts `{"username":"sam","event":"order-27-ready","order":"27","status":"ready"}` to `/api/_modules/notifications/send`. A repeated event for that recipient returns the same notice ID when the message matches. An opted-out recipient can return a null ID.
2. The module records the notification in the database. This row is the **outbox**, the durable record of work still to deliver. `useOutbox` publishes after commit. A rollback does not call the publisher.
3. A worker with global `notifications.deliver` posts the notice ID to `/api/_modules/notifications/deliver`. The API checks the recipient's current preferences and account status. `useDelivery` supplies the actual delivery function.

### Register the publisher

Save this as `apps/api/binding.ts`. Ensure the API package resolves the built CLI before importing `@srijika/cli/queue`. Call `bind(jobs, send)` once at startup with a queue and a server-side sender. Use the third argument of `send(recipient, message, idempotencyKey)` to deduplicate the external effect. Keep delivery timeouts short because the module holds a database transaction.

```ts
import type { JobQueue } from '@srijika/cli/queue';
import { useOutbox } from './src/shared/modules/notifications/outbox.ts';
import { useDelivery } from './src/shared/modules/notifications/worker.ts';

export type Notice = { id: string; created: string };

export function bind(jobs: JobQueue<Notice>, send: Parameters<typeof useDelivery>[0]) {
  useDelivery(send);
  useOutbox(async (notice) => {
    await jobs.enqueue({
      id: notice.id,
      payload: notice,
      deadlineMs: Date.parse(notice.created) + 86400000,
      maxAttempts: 5,
    });
  });
}
```

The one-day deadline and five attempts are example policies. Use a durable provider for real deliveries. For a custom order transaction, use the generated `notifications/queue.ts` helper `enqueue(db, recipientId, event, template)` in the same transaction as the order change. When using the module context, pass the resulting non-null ID to `schedule(context, id)` from `outbox.ts`. Otherwise run the replay step below after commit. The low-level helper only records the row. Calling the sender before commit would allow a rolled-back order to trigger a delivery.

### Process a committed notice

A worker can run separately from the API. Give it access to the same durable queue or a remote binding. Save the example as `apps/api/delivery.ts`. Supply an authenticated server-side request function that sends JSON, checks HTTP success, reads `data.state` and rejects unexpected responses. Use a dedicated service account, keep its session private and pass the abort signal through to the HTTP client.

```ts
import { createWorker, type JobQueue } from '@srijika/cli/queue';
import type { Notice } from './binding.ts';

type Deliver = (body: { id: string }, signal: AbortSignal) => Promise<string>;

export function deliveryWorker(
  jobs: JobQueue<Notice>,
  deliver: Deliver,
  alert: (id: string) => void,
) {
  return createWorker(
    jobs,
    async (job, signal) => {
      const id = job.payload.id;
      const state = await deliver({ id }, signal);
      if (state === 'failed') alert(id);
      if (!['sent', 'skipped', 'failed', 'idle'].includes(state)) throw new Error('Retry delivery');
    },
    { retryMs: 1000 },
  );
}
```

Call `deliveryWorker(jobs, deliver, alert)` at worker startup. Have `deliver` use `POST /api/_modules/notifications/deliver` with `{"id":"<notice-id>"}` to target this notice. The older `{}` form selects the next queued message. A provider error can return HTTP success with `queued`. That state needs a retry. The module marks the notification `failed` after three delivery failures. This counter is separate from queue claims, which can also fail during transport. A worker can acknowledge a terminal module result while the notification still needs operator attention.

### Recover missed publication or failed delivery

A process may stop after committing a notice and before publishing it. A failed publisher leaves the notice queued and emits a warning. On a running API, recover through the authenticated replay route. This also works when the API holds the exclusive lock on the project's SQLite database.

1. Register the outbox publisher. With global `notifications.deliver`, send `POST /api/_modules/notifications/replay` with JSON `{}`. An unconfigured outbox returns HTTP 503.
2. Read the response, for example `{"data":{"next":null,"count":1}}`. Each page selects up to 100 queued notices in ID order. Publication runs after commit. The count measures selected notices, so check the worker and publisher logs to confirm delivery.
3. If `data.next` contains an ID, send the same request with `{"after":"<that-id>"}`. Stop when `data.next` is `null`. Start later sweeps with `{}` to include new notices. The queue deduplicates repeated publications by ID.

If your application already has a committed database connection, it can call `replayOutbox(db, after)` from `outbox.ts` directly. Start with `after = ''` and pass the returned ID to each subsequent call until it returns `null`. Keep this call outside any open transaction.

Replay preserves terminal queue states. Check failed deliveries separately.

- On `failed`, repair the sender and post `{"id":"<notice-id>"}` to `/api/_modules/notifications/retry`. If the queue job is terminal, enqueue a fresh recovery job with a new job ID and deadline. Keep `payload.id` equal to the original notice ID so the provider receives the same idempotency key.
- For queue exhaustion or expiry, check the notification and the delivery provider before retrying. Never reset a completed job merely because the worker lost its response.

## Replace a provider

Keep the queue in the server binding and pass a typed interface into application code. The stores use different on-disk formats. Use a separate private absolute directory under an existing trusted parent for each native store. The local filesystem must support locks and reliable file synchronization. Keep a single active owner for each native snapshot and preserve its configuration across restarts. Use an external provider for distributed consumers or histories larger than the local stores allow.

- **TypeScript** accepts a `JobQueue<T>` with asynchronous `enqueue`, `claim`, `ack`, `retry`, `status` and `close`. The [server](../examples/job-queue/serve.ts) and [client](../examples/job-queue/port.ts) use trusted Node message ports. With a `MessageChannel`, bind `serve(port1, jobs)` and pass `port<Payload>(port2)` to the same worker. Copy all the TypeScript files in `examples/job-queue/` together. Close the client after draining and call the cleanup function returned by `serve` before closing the provider. Keep the queue and storage credentials on the server side.
- **Go** uses `github.com/bestmaa/srijika-studio/packages/go-queue`. Implement `queue.Queue[T]` with `Enqueue`, `Claim`, `Ack` and `Retry`. Use `queue.New[T](config)` in memory or `queue.Open[T](directory, config)` for a private snapshot. Set `queue.Config{Concurrency: 2, LeaseMS: 30000}` and `MaxAttempts` on each job. Cancel the context passed to `queue.Run` and let accepted calls drain before closing the store. The [Go example](../packages/go-queue/cmd/example/main.go) exercises both bindings. The local store allows up to 10,000 jobs and 8 MiB of payloads in total.
- **Rust** uses `srijika_queue::Queue<T>`. Choose `Local::<T>::memory(config)` or `Local::<T>::open(path, config)`. Set the attempt limit, concurrency, lease and retry delay in `Config`. Supply Unix milliseconds to each call. Use `run_one(&queue, now, handle)` with a clock function and a handler that stops by `lease_until_ms`. A handler error schedules a retry. `shutdown(now_ms)` stops intake. Finish active leases and poll shutdown until drained. The [Rust example](../crates/backend-queue/examples/orders/main.rs) reopens a saved queue. Local storage holds up to 1,024 jobs, including completed jobs kept for deduplication.

## Test a binding

From the repository root with Go 1.25+, a C compiler for the race check and the pinned Rust toolchain, run the following checks. Set `export SRIJIKA_TEST_POSTGRES_BIN="$(pg_config --bindir)"` in the test environment to include PostgreSQL coverage.

```sh
pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts --maxWorkers=2 test/backend-queue.test.ts test/modules.test.ts
(cd packages/go-queue && GOWORK=off go test -race ./... && GOWORK=off go run ./cmd/example)
cargo test --locked --manifest-path crates/backend-queue/Cargo.toml
cargo run --locked --manifest-path crates/backend-queue/Cargo.toml --example orders
```

Verify that a rolled-back order produces no delivery. Repeat the same event, interrupt a worker before acknowledgment, exhaust a retry budget, restart the provider and shut down with a claim in progress. Confirm the recipient sees the effect only once when the delivery provider honors the idempotency key.
