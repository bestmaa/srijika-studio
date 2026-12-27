# Scoped backend reads

Import the opt-in Node helpers from `@srijika/cli/data`. Existing backend operations and
policies work without them. Authorize every call before reuse. Derive the tenant, actor
and permission revision from verified server state. Change the revision when access or
the visible fields change. Keep one reader per operation and projection. Include every
other input to the read in the key. Labels must be nonempty and at most 512 characters.

## Read a product

A request reader shares only overlapping work for the same key. It forgets successes
and failures at settlement. Construct one reader per request and pass the request signal.
Cancellation rejects all waiters and discards late results. The pending key limit defaults
to 64 and accepts 1–1,024. Writes go directly to the storage layer.

```ts
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { createRequestReader, type ReadScope } from '@srijika/cli/data';

const db = new DatabaseSync(':memory:');
db.exec(`CREATE TABLE products(tenant, owner, id, title);
  INSERT INTO products VALUES ('north','sam','1','Bread'), ('south','sam','1','Salt')`);
const scope: ReadScope = { tenant: 'north', actor: 'sam', permissions: 'v1' };
const query = db.prepare('SELECT title FROM products WHERE tenant=? AND owner=? AND id=?');
let queries = 0;
const product = createRequestReader(scope, (access, id) => {
  queries++;
  return Promise.resolve(query.get(access.tenant, access.actor, id)?.['title']);
});
assert.deepEqual(await Promise.all([product('1'), product('1')]), ['Bread', 'Bread']);
assert.equal(queries, 1);
db.close();
```

## Reuse changing records

Use a single coordinator per namespace and projection with a bounded cache provider.
The following example takes an authorized source read and the storage operation that
commits a change. Supply plain JSON records with optional top-level dates.

```ts
import { memoryCache } from '@srijika/cli/cache';
import { createRecordCache, type RecordReader } from '@srijika/cli/data';

export function products(select: RecordReader<{ id: string; title: string }>) {
  const cache = createRecordCache(select, {
    provider: memoryCache(256),
    namespace: 'products',
    ttlMs: 5_000,
    capacity: 256,
  });
  return { read: cache.read, commit: cache.write, identityChanged: cache.invalidate };
}
```

Call `read(scope, id, signal)` only after checking access. Cancelling one waiter leaves
shared work available to other callers. Use `commit(() => save(...))` for each write.
Each invocation runs independently and clears the namespace on settlement, including
uncertain failures. Call `identityChanged()` on sign-out, a permission change or a write
outside this coordinator. Invalidation aborts outstanding fills and makes late writes
unreachable even when a provider fails. The coordinator is local to one process.
Distribute invalidation to every instance or bypass reuse for external writers.

Configure 1–100,000 retained keys, 1–86,400,000 milliseconds of lifetime and optionally
1–1,024 concurrent fills (default 64). The provider must cap its own storage. Oversized
records above the 1 MiB envelope limit bypass storage. Provider timeouts after 100 ms and
provider errors fall back to source reads. The same `maxPending` limit separately bounds
provider calls, including timed-out calls until they settle. While all provider slots are
busy, reads go to the source and invalidation still clears local access to stored entries.
Source failures propagate without being cached.

## Schedule related reads

Name up to 256 reads and provide a concurrency bound from 1 to 64. Each read receives
a cancellation signal and only the results it depends on. Missing dependencies, duplicates
and cycles reject before work starts. Results follow declaration order. On failure or caller
cancellation, queued reads stop and running reads receive cancellation. Pass the signal to
the underlying operation so it can release resources promptly.

```ts
import assert from 'node:assert/strict';
import { scheduleReads } from '@srijika/cli/data';

const counts = await scheduleReads<number>(
  [
    { id: 'open', read: () => Promise.resolve(8) },
    { id: 'closed', read: () => Promise.resolve(3) },
    {
      id: 'total',
      after: ['open', 'closed'],
      read: (_, values) => Promise.resolve(values.get('open')! + values.get('closed')!),
    },
  ],
  { concurrency: 2 },
);
assert.deepEqual(counts, [8, 3, 11]);
```

## Fetch a list in batches

Create a new loader for each request, scope and projection. Submit keys in the same turn.
The loader groups identical pending keys and executes batches serially. Supply a batch
size from 1 to 512 and optionally a pending key limit from 1 to 4,096 (default 1,024).
A missing key yields `undefined`. A failed batch rejects just its keys and permits retry.
The request signal cancels active and queued work.

```ts
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createBatchReader } from '@srijika/cli/data';

const db = new DatabaseSync(':memory:');
db.exec(`CREATE TABLE products(tenant, owner, id, title);
  INSERT INTO products VALUES ('north','sam','1','Bread'), ('north','sam','2','Cake'),
    ('north','kim','3','Salt'), ('south','sam','4','Water')`);
const scope = { tenant: 'north', actor: 'sam', permissions: 'v1' };
const product = createBatchReader(
  scope,
  ({ tenant, actor }, ids) => {
    const placeholders = ids.map(() => '?').join(',');
    const sql =
      'SELECT id, title FROM products WHERE tenant=? AND owner=? AND id IN (' + placeholders + ')';
    const rows = db.prepare(sql).all(tenant, actor, ...ids);
    return Promise.resolve(new Map(rows.map((row) => [String(row['id']), String(row['title'])])));
  },
  { batchSize: 32 },
);
const titles = await Promise.all(['2', '1', '3', '4', '2'].map(product));
assert.deepEqual(titles, ['Cake', 'Bread', undefined, undefined, 'Cake']);
db.close();
```

## Synchronize a collection

Create one synchronizer per collection and projection. Supply complete, authorized snapshots
in commit order. Preserve the revision on the client. Replace the entire local collection
on `full`. On `delta`, upsert `records` by ID and delete the IDs in `removed`. Applying a
response twice is safe. Empty changes retain the revision. A change in ordering alone has
no effect.

```ts
import assert from 'node:assert/strict';
import { createRecordSync } from '@srijika/cli/data';

const sync = createRecordSync<{ id: string; title: string }>({
  maxScopes: 16,
  maxRecords: 500,
  maxChanges: 200,
});
const scope = { tenant: 'north', actor: 'sam', permissions: 'v1' };
const page = sync(scope, [{ id: '1', title: 'Bread' }]);
const changes = sync(scope, [], page.revision);
assert.deepEqual(changes.removed, ['1']);
assert.equal(sync({ ...scope, permissions: 'v2' }, [], page.revision).kind, 'full');
```

Each scope retains the latest snapshot and a bounded history of changed IDs. Choose
1–64 scopes and 1–10,000 records and changes. The plain JSON records together must fit
in 1 MiB per snapshot. History drops complete revisions when it reaches the change limit.
A missing, stale or foreign revision produces a full refresh, as do scope eviction and
process restart. Use a new permission revision when access changes. This helper reduces
response size and still reads the complete authorized dataset. Never pass a partial page.

## Bound queue deliveries

Use `createWorker` from `@srijika/cli/queue` with a local or custom queue. Limit simultaneous
claim and delivery attempts per worker to 1–10,000 (default 10,000). The queue still enforces
its own shared concurrency limit. A saturated, stopped or empty worker returns `false`
from `runOne()`. Call `stop()` to stop accepting work and wait for accepted attempts before
closing the queue. Handlers must honor the lease signal and tolerate repeat delivery.

```ts
import assert from 'node:assert/strict';
import { createWorker, openQueue, type WorkerEvent } from '@srijika/cli/queue';

const queue = await openQueue<string>({ concurrency: 4, leaseMs: 5_000 });
await queue.enqueue({
  id: 'item-1',
  payload: '1',
  deadlineMs: Date.now() + 60_000,
  maxAttempts: 3,
});
const events: WorkerEvent[] = [];
const worker = createWorker(
  queue,
  async (job, signal) => {
    signal.throwIfAborted();
    assert.equal(job.payload, '1');
  },
  { concurrency: 2, retryMs: 100, observe: (event) => events.push(event) },
);
await worker.runOne();
await worker.stop();
await queue.close();
assert.equal(events[0]?.outcome, 'acknowledged');
```

Events report claim and processing time in milliseconds. SQLite leases also include
`readyAtMs`, so `waitMs` measures time since eligibility, excluding retry backoff.
For abandoned deliveries, eligibility starts when the previous lease expired. Custom
providers can omit that timestamp. A handler rejection requests a retry.
A `retried` event means the queue accepted that request and may have exhausted the budget.
A claim, lease or acknowledgement failure emits `failed` and propagates to the caller.
Reports omit IDs, tokens, payloads and error text. Observer errors leave delivery unchanged.

## Configure the PostgreSQL service

Set `postgres` on the server's existing runtime bindings. Authorization and startup schema
checks still run. PostgreSQL uses the application role from `DATABASE_URL`. The settings
apply to service transactions and sessions. Migration connections and the SQLite and
PGlite drivers keep their separate lifecycles.

```ts
import type { PoolEvent, RuntimeBindings } from '@srijika/cli/backend';

export function configure(bindings: RuntimeBindings, record: (event: Readonly<PoolEvent>) => void) {
  return {
    ...bindings,
    postgres: {
      maxConnections: 8,
      maxWaiting: 32,
      connectionTimeoutMs: 2_000,
      idleTimeoutMs: 10_000,
      observe: record,
    },
  } satisfies RuntimeBindings;
}
```

| Setting               | Default | Accepted range |
| --------------------- | ------: | -------------: |
| `maxConnections`      |      10 |        1–1,000 |
| `maxWaiting`          |   1,024 |       1–10,000 |
| `connectionTimeoutMs` |  10,000 |      1–300,000 |
| `idleTimeoutMs`       |  10,000 |    1–3,600,000 |

Use integers. The acquisition deadline includes time waiting for a slot. Requests beyond
the waiting limit or deadline fail with status 503. The service checks the elapsed wait
before connecting and again before handing over a session, including when timers run late.
The deadline leaves running SQL alone.
An `acquired` event reports elapsed wait in milliseconds, active slots, queued callers and
configured limits. Other outcomes report saturation, timeout, release, discard or provider
failure. A failed session release emits `release-error` and preserves the transaction
result or original error. Monitor these events to detect cleanup problems. Events exclude
credentials, SQL and provider error text. Keep observers short.

A server can supply `postgres.createPool(limits)` to return a `PostgresPool` for the same
verified database and role. Each `connect(signal)` must honor the acquisition signal and
resolve to a session with `query` and `release(discard)`. Recycle successful sessions and
discard failed or late ones. Enforce idle expiry in the provider. Service shutdown waits
for accepted work and ends the pool once. Custom providers must settle cancelled attempts
and release promptly so shutdown can complete.

## Verify

Run these checks from the repository root with workspace dependencies installed.

```sh
pnpm --filter @srijika/cli build
node --experimental-strip-types packages/cli/test/data-candidate.mts
pnpm --filter @srijika/developer-engine exec vitest run test/backend-data test/backend-queue.test.ts test/backend-worker.test.ts
SRIJIKA_TEST_POSTGRES_BIN="$(pg_config --bindir)" pnpm --filter @srijika/developer-engine exec vitest run test/backend-postgres-pool.test.ts test/backend-cache.test.ts
```

The last command requires local PostgreSQL server binaries. It creates temporary clusters,
runs synthetic transactions and checks reuse, timeouts and cleanup. Omit the environment
variable to run only the provider, SQLite and PGlite cases in those files.
