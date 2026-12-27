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
provider errors fall back to source reads. Source failures propagate without being cached.

## Verify

Run these checks from the repository root with workspace dependencies installed.

```sh
pnpm --filter @srijika/cli build
node --experimental-strip-types packages/cli/test/data-candidate.mts
pnpm --filter @srijika/developer-engine exec vitest run test/backend-data.test.ts
```
