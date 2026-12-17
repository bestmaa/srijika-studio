import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  memoryCache,
  slotCache,
  type CacheBinding,
  type CacheProvider,
} from '../src/backend/cache.js';
import { inspectBackend } from '../src/backend/compiler.js';
import { initializeBackend } from '../src/backend/database.js';
import { createBackendHttpApp } from '../src/backend/http.js';
import { planBackendMigration, runBackendMigrations } from '../src/backend/migrations.js';
import type { Call, Scope, RuntimeBindings } from '../src/backend/runtime-bindings.js';
import { withPostgres } from './rust-postgres.js';

const source = [
  'export default {',
  "id:'orders',",
  "fields:{id:{type:'uuid', primary:true},",
  "note:{type:'text',required:true,writable:true},",
  "internal_note:{type:'text',private:true},",
  "ready:{type:'boolean',writable:true},",
  "created:{type:'timestamp',writable:true}},",
  "operations:{list:{policy:'staff'},read:{policy:'staff'},",
  "create:{policy:'staff'},update:{policy:'staff'},delete:{policy:'staff'}}",
  '} as const;',
].join('\n');
const time = '2026-05-01T01:02:03.000Z';
const cleanup: (() => Promise<void>)[] = [];
async function temp() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'sj-cache-')));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  return root;
}
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  for (const task of cleanup.splice(0).reverse()) await task();
});
const actorScope: CacheBinding['scope'] = (call) =>
  typeof call.actor === 'string' ? { kind: 'actor', tenant: 'shop', actor: call.actor } : false;
const policy = (call: Call): Scope => ({
  where: { internal_note: 'branch-1' },
  ...(call.actor === 'waiter' ? { readable: ['id'] } : {}),
});

async function start(
  provider?: CacheProvider,
  driver: 'sqlite' | 'pglite' | 'postgres' = 'sqlite',
) {
  const root = await temp();
  await initializeBackend(root, driver);
  const dir = join(root, 'src/features/orders');
  await mkdir(dir);
  await writeFile(join(dir, 'orders.resource.ts'), source);
  await planBackendMigration(root);
  await runBackendMigrations(root, 'apply');
  const { model } = await inspectBackend(root);
  const route = vi.fn(() => true);
  const authorize = vi.fn((call: Call): Scope | false => policy(call));
  const choose = vi.fn(actorScope);
  const bindings: RuntimeBindings = {
    authenticate: (request) => request.headers.get('authorization'),
    routeAccess: route,
    policies: { staff: authorize },
    ...(provider && { cache: { provider, namespace: 'orders', scope: choose, ttlMs: 3000 } }),
  };
  const api = await createBackendHttpApp(root, model!, bindings);
  cleanup.push(api.close);
  const owner = 'manager';
  const created = await api.execute({
    resource: 'orders',
    operation: 'create',
    actor: owner,
    input: { note: 'seat 7', ready: true, created: time },
  });
  const id = (created.data as Record<string, string>)['id']!;
  const read = (actor: unknown = owner) =>
    api.execute({ resource: 'orders', operation: 'read', actor, id });
  const patch = (note: string) =>
    api.execute({ resource: 'orders', operation: 'update', actor: owner, id, input: { note } });
  const http = (actor: string) =>
    api.app.request('/api/orders/' + id, { headers: { authorization: actor } });
  return { api, read, patch, id, route, authorize, choose, http, bindings };
}
function observed(store = memoryCache()) {
  return {
    read: vi.fn(store.read.bind(store)),
    write: vi.fn(store.write.bind(store)),
    invalidate: vi.fn(store.invalidate.bind(store)),
  };
}

describe.each(['disabled', 'memory', 'slots'])('%s reads', (mode) => {
  it('preserves live route, row and field checks for two accounts on one order', async () => {
    const store = observed(mode === 'slots' ? slotCache() : memoryCache());
    const active = mode !== 'disabled';
    const { id, route, authorize, http, read, patch } = await start(active ? store : undefined);
    const record = { data: { id, note: 'seat 7', created: time, ready: true } };
    const first = await http('manager');
    expect(await first.json()).toEqual(record);
    expect(await (await http('manager')).json()).toEqual(record);
    expect(route).toHaveBeenCalledTimes(3);
    expect(authorize).toHaveBeenCalledTimes(3);
    expect(store.write).toHaveBeenCalledTimes(active ? 1 : 0);
    expect(await read('waiter')).toEqual({ data: { id } });
    expect(await read('waiter')).toEqual({ data: { id } });
    if (active) {
      expect(store.write).toHaveBeenCalledTimes(2);
      const [[manager, body], [waiter, limited]] = store.write.mock.calls as [
        [string, string, number],
        [string, string, number],
      ];
      expect(manager).not.toBe(waiter);
      expect(manager).toMatch(/^orders:[0-9a-f]{64}$/);
      expect(body).not.toContain('branch-1');
      expect(limited).not.toContain('seat 7');
    }
    route.mockReturnValueOnce(false);
    expect((await http('manager')).status).toBe(403);
    authorize.mockReturnValueOnce(false);
    expect((await http('manager')).status).toBe(403);
    authorize.mockReturnValueOnce({ where: { internal_note: 'outside' } });
    expect((await http('manager')).status).toBe(404);
    expect(store.write).toHaveBeenCalledTimes(active ? 2 : 0);
    authorize.mockReturnValueOnce({ where: { internal_note: 'branch-1' }, readable: ['id'] });
    expect(await read()).toEqual({ data: { id } });
    await patch('seat 9');
    expect(await (await http('manager')).json()).toEqual({
      data: { ...record.data, note: 'seat 9' },
    });
    expect(store.invalidate).toHaveBeenCalledTimes(active ? 2 : 0);
  });
});

it('never caches missing records, errors, list results, authentication or invalid scopes', async () => {
  const store = observed();
  const { api, choose, read, authorize, id } = await start(store);
  await api.execute({ resource: 'orders', actor: 'manager', operation: 'list' });
  await expect(
    api.execute({
      resource: 'orders',
      actor: 'manager',
      id,
      operation: 'read',
      query: new URLSearchParams('bad=1'),
    }),
  ).rejects.toMatchObject({ status: 400 });
  choose.mockReturnValueOnce({ kind: 'public', tenant: 'shop' });
  await read();
  choose.mockReturnValueOnce({ kind: 'actor', tenant: '', actor: 'manager' });
  await read();
  choose.mockImplementationOnce(() => {
    throw new Error('not cacheable');
  });
  await read();
  await read(null);
  expect(store.read).not.toHaveBeenCalled();
  expect(store.write).not.toHaveBeenCalled();
  authorize.mockReturnValueOnce({});
  choose.mockReturnValueOnce({ kind: 'public', tenant: 'shop' });
  await read(null);
  expect(store.write).toHaveBeenCalledTimes(1);
  await api.execute({ resource: 'orders', actor: 'manager', id, operation: 'delete' });
  await expect(read()).rejects.toMatchObject({ status: 404 });
  expect(store.write).toHaveBeenCalledTimes(1);
});

it('treats provider failure, timeout and mismatched actor values as misses', async () => {
  const store = observed();
  const { id, read, patch } = await start(store);
  store.read.mockRejectedValueOnce(new Error('backend detail'));
  expect(await read()).toMatchObject({ data: { note: 'seat 7' } });
  const manager = store.write.mock.calls[0]![1];
  store.read.mockReturnValueOnce(manager);
  expect(await read('waiter')).toEqual({ data: { id } });
  expect(store.write).toHaveBeenCalledTimes(2);
  store.invalidate.mockRejectedValueOnce(new Error('offline'));
  await patch('seat 2');
  store.read.mockReturnValueOnce(manager);
  store.write.mockRejectedValueOnce(new Error('offline'));
  expect(await read()).toMatchObject({ data: { note: 'seat 2' } });
  store.read.mockReturnValueOnce(new Promise(() => {}));
  expect(await read()).toMatchObject({ data: { note: 'seat 2' } });
  expect(store.write).toHaveBeenCalledTimes(4);
});

it('invalidates after a committed custom transaction but keeps entries after a rollback', async () => {
  const store = observed();
  const { api, id, read } = await start(store);
  await read();
  const sql = 'UPDATE srijika_data_orders SET note=$1 WHERE id=$2';
  await expect(
    api.transaction(async (db) => {
      await db.query(sql, ['rolled back', id]);
      throw new Error('undo');
    }),
  ).rejects.toThrow('undo');
  expect(await read()).toMatchObject({ data: { note: 'seat 7' } });
  expect(store.invalidate).toHaveBeenCalledTimes(1);
  expect(store.write).toHaveBeenCalledTimes(1);
  await api.transaction((db) => db.query(sql, ['saved', id]));
  expect(store.invalidate).toHaveBeenCalledTimes(2);
  expect(await read()).toMatchObject({ data: { note: 'saved' } });
});

it('keeps timestamps typed and checks expiry even if a provider ignores TTL', async () => {
  const store = observed();
  const { read, choose } = await start(store);
  const clock = vi.spyOn(Date, 'now').mockReturnValue(10000);
  const first = await read();
  expect(first).toMatchObject({ data: { created: new Date(time) } });
  expect(await read()).toEqual(first);
  const stale = store.write.mock.calls[0]![1];
  clock.mockReturnValue(13000);
  store.read.mockReturnValueOnce(stale);
  expect(await read()).toEqual(first);
  expect(store.write).toHaveBeenCalledTimes(2);
  choose.mockReturnValueOnce({ kind: 'actor', actor: 'manager', tenant: 'second' });
  expect(await read()).toEqual(first);
  expect(store.write.mock.calls[2]![0]).not.toBe(store.write.mock.calls[0]![0]);
});

it.each([memoryCache, slotCache])('bounds keys and expires entries for %s', async (create) => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
  const store = create(1);
  await store.write('orders:a', 'one', 20);
  await store.write('orders:b', 'two', 20);
  expect(await store.read('orders:a')).toBeNull();
  await store.invalidate('other');
  expect(await store.read('orders:b')).toBe('two');
  clock.mockReturnValue(1020);
  expect(await store.read('orders:b')).toBeNull();
  await store.write('orders:b', 'three', 20);
  await store.invalidate('orders');
  expect(await store.read('orders:b')).toBeNull();
});

it('applies the same record gate on PGlite', async () => {
  const store = observed();
  const { read } = await start(store, 'pglite');
  expect(await read()).toEqual(await read());
  expect(store.write).toHaveBeenCalledTimes(1);
}, 30000);
const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];
it.skipIf(!bin)(
  'detects external PostgreSQL writes and ownership changes on a warm cache',
  async () => {
    await withPostgres(await temp(), bin!, async ({ url, admin }) => {
      vi.stubEnv('DATABASE_URL', url);
      vi.stubEnv('MIGRATION_DATABASE_URL', url);
      const store = observed();
      const { id, read, api } = await start(store, 'postgres');
      try {
        expect(await read()).toEqual(await read());
        expect(store.write).toHaveBeenCalledTimes(1);
        await admin.query('UPDATE srijika_data.orders SET note=$1 WHERE id=$2', ['new', id]);
        expect(await read()).toMatchObject({ data: { note: 'new' } });
        await admin.query('UPDATE srijika_data.orders SET internal_note=$1 WHERE id=$2', [
          'outside',
          id,
        ]);
        await expect(read()).rejects.toMatchObject({ status: 404 });
      } finally {
        await api.close();
      }
    });
  },
  30000,
);

it('ignores a delayed write from an earlier generation after a successful update', async () => {
  const store = observed();
  const { read, patch } = await start(store);
  let release!: () => void;
  store.write.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  );
  expect(await read()).toMatchObject({ data: { note: 'seat 7' } });
  const [oldKey, oldValue] = store.write.mock.calls[0]!;
  await patch('seat 10');
  release();
  store.read.mockReturnValueOnce(oldValue);
  expect(await read()).toMatchObject({ data: { note: 'seat 10' } });
  expect(store.write.mock.calls[1]![0]).not.toBe(oldKey);
});

it.each(['POST', 'PATCH', 'PUT', 'DELETE', 'GET'])(
  'invalidates module changes only after a committed %s',
  async (method) => {
    const store = observed();
    const { id, read, bindings, api } = await start(store);
    await read();
    bindings.modules = async (request, db) => {
      await db.query('UPDATE srijika_data_orders SET note=$1 WHERE id=$2', ['after module', id]);
      return new Response(null, { status: request.headers.has('x-commit') ? 204 : 409 });
    };
    const invoke = (commit: boolean) =>
      api.moduleRequest(
        new Request('https://shop.example/api/_modules/changes/apply', {
          method,
          headers: commit ? { 'x-commit': 'yes' } : {},
        }),
      );
    expect((await invoke(false)).status).toBe(409);
    expect(await read()).toMatchObject({ data: { note: 'seat 7' } });
    expect(store.write).toHaveBeenCalledTimes(1);
    expect(store.invalidate).toHaveBeenCalledTimes(1);
    expect((await invoke(true)).status).toBe(204);
    expect(store.invalidate).toHaveBeenCalledTimes(2);
    expect(await read()).toMatchObject({ data: { note: 'after module' } });
  },
);

it('does not publish a cache entry for a request cancelled during lookup', async () => {
  const store = observed();
  const { api, id } = await start(store);
  const abort = new AbortController();
  store.read.mockImplementationOnce(() => {
    abort.abort();
    return null;
  });
  await expect(
    api.execute({
      resource: 'orders',
      actor: 'manager',
      operation: 'read',
      id,
      signal: abort.signal,
    }),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(store.write).not.toHaveBeenCalled();
});

it('keeps the live row scope intact when the optional scope callback fails', async () => {
  const store = observed();
  const { read, authorize, choose } = await start(store);
  authorize.mockReturnValueOnce({ where: { internal_note: 'outside' } });
  choose.mockImplementationOnce((_, scope) => {
    if (scope.where) delete scope.where['internal_note'];
    throw new Error('No cache');
  });
  await expect(read()).rejects.toMatchObject({ status: 404 });
  expect(store.read).not.toHaveBeenCalled();
});
