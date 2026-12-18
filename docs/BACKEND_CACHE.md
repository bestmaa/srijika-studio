# Cache an order without sharing it across accounts

An owner can see an order's note. A second account can see only the order ID. Opening the same URL twice must preserve both views, and revoking access must take effect on the next request.

Caching starts **off**. A TypeScript service using [CLI 0.13.0](BACKEND_PATHS.md#install-the-candidate) can reuse a successful single-record result after checking the current request. Lists, queries, input-bearing requests, errors and permission decisions stay outside the cache. Go and Rust expose optional readers for service code. CLI 0.11.0 predates `@srijika/cli/cache`.

## Choose what to cache

- Omit `RuntimeBindings.cache` to execute every read normally. Return `false` from the scope callback for any record you have not explicitly approved.
- For a signed-in caller, use `{ kind: 'actor', tenant, actor }` with stable tenant and account IDs from trusted authentication. A shared role such as `editor` can represent many people. Never use that role, a credential or a caller-supplied query parameter as an account ID.
- Reserve `{ kind: 'public', tenant }` for anonymous reads of genuinely public, unfiltered data, such as a published menu. Keep account settings, payment details and secrets uncached. Only opt in to projected private reads if the provider can safely hold the result.
- Use a separate namespace per application and environment. Choose 1–64 ASCII letters, digits, hyphens or underscores. Set `ttlMs` to an integer from 1 to 86,400,000. Use a short lifetime and a capacity appropriate for the data.

## Compare disabled caching and two providers

Start in a [source checkout](DEVELOPMENT.md) with Node.js 22.23.4 or newer. These commands build the package and create a temporary SQLite workspace on Linux or WSL.

```sh
pnpm cli:build
repo="$PWD"
work="$(mktemp -d)"
mkdir -p "$work/node_modules/@srijika"
ln -s "$repo/packages/cli" "$work/node_modules/@srijika/cli"
cd "$work"
cli="$repo/packages/cli/dist/cli.mjs"
node "$cli" backend workspace create shop --target typescript --database sqlite --auth custom
node "$cli" backend migrate plan shop/apps/api
```

Review the SQL in `shop/apps/api/migrations/srijika`, then run `node "$cli" backend migrate apply shop/apps/api`. Save the three files below beside `shop/` in the temporary directory. The test calls the dispatcher in process. It opens no network listener.

### Select Orders by account

Save as `cache.mts`. This example has one fixed tenant and uses authenticated string account IDs. In your application, obtain both IDs from your verified principal. A missing or ambiguous identity should bypass caching.

```ts
import type { CacheBinding, CacheProvider } from '@srijika/cli/cache';

export function orderCache(provider: CacheProvider): CacheBinding {
  return {
    namespace: 'shop',
    ttlMs: 5000,
    provider,
    scope({ resource, operation, actor }) {
      if (resource !== 'orders' || operation !== 'read') return false;
      if (typeof actor !== 'string' || !actor.trim()) return false;
      return { kind: 'actor', tenant: 'restaurant-27', actor };
    },
  };
}
```

In a real API, add `cache: orderCache(memoryCache())` to the existing runtime bindings in `srijika.server.ts`. Import the helper and provider there. Keep the existing authentication, grants and policy functions. The second argument of `scope(call, policy)` contains the live policy result, including row constraints and field permissions. Keep the callback synchronous and free of side effects. A thrown exception, blank tenant or missing account scope bypasses the cache.

### Run the same checks for each provider

Save as `exercise.mts`. It creates an order, reads it twice, changes accounts, writes a new value and checks revocation.

```ts
import assert from 'node:assert/strict';
import type { AdapterContext } from '@srijika/cli/adapter';

type Viewer = { id: string; active: boolean };
export async function exercise({ dispatch }: AdapterContext, viewer: Viewer) {
  const base = 'http://localhost/api/orders';
  const headers = { 'content-type': 'application/json' };
  const write = (method: string, url: string, note: string) => {
    const body = JSON.stringify({ note });
    return dispatch(new Request(url, { method, headers, body }));
  };
  const created = await write('POST', base, 'Ready');
  assert.equal(created.status, 201);
  const result: unknown = await created.json();
  assert(result && typeof result === 'object' && 'data' in result);
  const item = result.data;
  assert(item && typeof item === 'object' && 'id' in item && typeof item.id === 'string');
  const { id } = item;
  const url = base + '/' + id;
  const read = () => dispatch(new Request(url));
  const row = async () => (await read()).json();
  assert.deepEqual(await row(), { data: { id, note: 'Ready' } });
  assert.deepEqual(await row(), { data: { id, note: 'Ready' } });
  viewer.id = 'account-2';
  assert.deepEqual(await row(), { data: { id } });
  viewer.id = 'account-1';
  assert.equal((await write('PATCH', url, 'Served')).status, 200);
  assert.deepEqual(await row(), { data: { id, note: 'Served' } });
  viewer.active = false;
  assert.equal((await read()).status, 403);
}
```

### Swap only the binding

Save as `check.mts`. The synthetic accounts below are for this local test only.

```ts
import { startBackendAdapter } from '@srijika/cli/adapter';
import type { RuntimeBindings } from '@srijika/cli/backend';
import { memoryCache, slotCache } from '@srijika/cli/cache';
import { orderCache } from './cache.mts';
import { exercise } from './exercise.mts';

for (const provider of [undefined, memoryCache(), slotCache()]) {
  const viewer = { id: 'account-1', active: true };
  const bindings: RuntimeBindings = {
    authenticate: () => viewer.id,
    policies: {
      editor: ({ actor }) => (viewer.active && actor === 'account-1' ? {} : false),
      reader: ({ actor }) => {
        if (!viewer.active) return false;
        if (actor === 'account-1') return {};
        return actor === 'account-2' ? { readable: ['id'] } : false;
      },
    },
    ...(provider && { cache: orderCache(provider) }),
  };
  const service = await startBackendAdapter('shop/apps/api', bindings, {
    version: 1,
    capabilities: [],
    start: (context) => exercise(context, viewer),
    async close() {},
  });
  await service.close();
}
```

Run `node --experimental-strip-types check.mts`. A successful run exits without an assertion failure for all three configurations. Both local providers default to 256 entries. `memoryCache()` evicts the least recently used entry. `slotCache()` replaces the previous occupant on a slot collision. Both may evict a value before its deadline. A miss reads the database.

## Check access and invalidate after commit

Every managed request still passes authentication, route checks and the named policy. Reusing a value also needs a live database check of the row and its current visibility. Budget for this query even on a hit. The service projects fields again before returning data. The cache cannot serve as an offline copy during database outages.

The TypeScript key uses a namespace and an opaque keyed digest over the service generation, tenant, actor scope, resource, record ID, policy name, row predicate, readable fields and database version. PostgreSQL uses the transaction and tuple identifiers of the row. SQLite uses the data version of the connection. Signed entries are bound to their key and expiry. **Values can contain readable application data.** Protect the provider, its transport and backups accordingly. Avoid recording keys or values in logs.

After a managed mutation or custom transaction commits, the service rotates the local cache generation and invalidates the namespace. SQLite also tracks changes made through module handlers regardless of HTTP method. PostgreSQL and PGlite invalidate after successful module requests other than GET, HEAD and OPTIONS. Keep those three methods read-only. A rollback preserves the current generation. A delayed fill from an older generation cannot become current again. Invalidation is deliberately broad, so a change to one order can evict other orders. Separate processes have separate generations. Coordinate other writers explicitly or leave caching off when correctness depends on changes the service cannot observe.

## Replace the provider

The TypeScript `CacheProvider` accepts synchronous or asynchronous methods. Keep the implementation in the server binding.

| Method                     | Responsibility                                                      |
| -------------------------- | ------------------------------------------------------------------- |
| `read(key)`                | Return the original string or `null` for a miss.                    |
| `write(key, value, ttlMs)` | Keep the string intact and expire it within the given milliseconds. |
| `invalidate(namespace)`    | Remove entries under the exact `namespace + ':'` prefix.            |

The TypeScript service waits up to 100 ms for each asynchronous provider call. A timeout stops waiting while the underlying work may continue. Set shorter I/O deadlines inside the provider and avoid blocking the event loop. A failed or slow lookup falls back to the authorized database read. Invalid or expired entries cannot satisfy a read. A failed invalidation cannot reverse a committed write. This server-side binding does not change HTTP caching headers or browser behavior.

### Native services

Share one cache across all readers and writers of the same data in a process. Notify each instance after an external commit. The native libraries require explicit binding. Keep providers trusted because projected values can contain private data. Perform live authorization in the callback on every request. Include the operation, record constraints and policy revision in the scope whenever they affect the result.

- The [Go example](../packages/go-cache/cmd/example/main.go) uses `github.com/bestmaa/srijika-studio/packages/go-cache`. Compare `cache.New(nil, ttl)`, `cache.New(cache.NewMemory(256), ttl)` and `cache.New(cache.NewSlots(256), ttl)` with a `time.Duration` lifetime. Pass a `cache.Record` containing tenant, resource and ID to `reader.Read(ctx, record, authorize, load)`. Return an explicit field allowlist in `cache.Scope`, even when disabled. Set `Cacheable` only for safe scalar projections with a known actor and policy. Call `reader.Invalidate(ctx, record)` only after commit. A custom `cache.Provider` must support concurrent calls and respect the context deadline.
- The [Rust example](../crates/backend-cache/examples/orders/main.rs) uses `srijika_cache::Cache`. Choose `Cache::disabled()`, `Cache::new(Memory::default())` or `Cache::new(Sqlite::open()?)` with the optional `sqlite` feature. SQLite runs in memory. In `cache.read(now_ms, authorize, load)`, return `Access` with allowed fields and optional `Scope` covering record, actor, route, policy and lifetime. Use `cache.change(&record, || transaction())` when success means committed, or call `cache.invalidate(&record)` after commit. A custom `Provider` must bound synchronous calls and avoid calling back into the cache.

## Verify your integration

From the repository root, use Go 1.25+, a C compiler and the pinned Rust toolchain. To include PostgreSQL coverage alongside SQLite and PGlite, set `export SRIJIKA_TEST_POSTGRES_BIN="$(pg_config --bindir)"` in a test environment.

```sh
pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts test/backend-cache.test.ts
(cd packages/go-cache && export GOWORK=off && go test -race -mod=readonly ./... && go vet -mod=readonly ./... && go run -mod=readonly ./cmd/example)
cargo test --locked --manifest-path crates/backend-cache/Cargo.toml --features sqlite
cargo run --locked --manifest-path crates/backend-cache/Cargo.toml --features sqlite --example orders
```

Run your own provider against the disabled configuration. Compare results across tenants, users, field restrictions and permission changes. Check expiry, a failed provider, a committed write, a rolled-back write and a read that finishes after invalidation. Confirm that denied and failed reads never populate the cache.
