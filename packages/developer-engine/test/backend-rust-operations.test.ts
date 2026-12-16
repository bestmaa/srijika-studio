import { randomUUID } from 'node:crypto';
import { copyFile, cp, mkdir, mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Client as PgClient } from 'pg';
import { expect, it, onTestFinished, vi } from 'vitest';
import {
  planBackendMigration,
  readMigrations,
  runBackendMigrations,
} from '../src/backend/migrations.js';
import { inspectBackendArchitecture } from '../src/backend/architecture-only.js';
import { cancelled, checkOrders, order } from './compatibility/orders.js';
import { withPostgres } from './rust-postgres.js';
import {
  bounded,
  originalClient,
  prepare,
  release,
  tokens,
  withOrders,
  type Call,
  type Client,
  type Order,
  type Tokens,
} from './rust-operations.js';

const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];
const endpoint = '/api/orders';
const denied = { status: 403, body: { error: 'Operation forbidden.' } };
const conflict = { status: 409, body: { error: 'The operation conflicts with existing data.' } };
const missing = { status: 404, body: { error: 'Record not found.' } };

type Orders = ReturnType<Client['createClient']>['orders'];
function client(sdk: Client, baseUrl: string, token: string) {
  return sdk.createClient({
    baseUrl,
    headers: { authorization: 'Bearer ' + token },
    fetch: bounded,
  }).orders;
}

async function stored(admin: PgClient, row: Order) {
  const records = await admin.query<Record<string, unknown>>(
    'SELECT * FROM srijika_data.orders WHERE id=$1',
    [row.id],
  );
  expect(records.rows).toEqual([{ ...row, internal_note: 'staff only' }]);
}

async function parity(call: Call, actors: Tokens, admin: PgClient, alpha: Order, beta: Order) {
  const { editorToken: editor, readerToken: reader, scopedToken: scoped } = actors;
  const a = endpoint + '/' + alpha.id;
  const b = endpoint + '/' + beta.id;
  expect(await call('', 'GET', endpoint)).toEqual(denied);
  expect(await call('unknown', 'GET', endpoint)).toEqual(denied);
  expect(await call(reader, 'POST', endpoint, { note: 'denied' })).toEqual(denied);
  expect(await call(reader, 'PATCH', b, { note: 'denied' })).toEqual(denied);
  expect(await call(reader, 'POST', b + '/cancel', { grams: 100 })).toEqual(denied);
  expect(await call(reader, 'GET', a)).toEqual({ status: 200, body: { data: alpha } });
  expect(await call(editor, 'GET', b)).toEqual({ status: 200, body: { data: beta } });
  expect(await call(editor, 'POST', a + '/cancel', { grams: 250 })).toEqual({
    status: 200,
    body: { data: alpha },
  });
  await stored(admin, alpha);
  expect(await call(editor, 'DELETE', b)).toEqual({
    status: 404,
    body: { error: 'Unknown operation.' },
  });
  const data = { id: beta.id, note: beta.note };
  expect(await call(scoped, 'GET', b)).toEqual({ status: 200, body: { data } });
  expect(await call(scoped, 'GET', a)).toEqual(missing);
  expect(await call(scoped, 'GET', endpoint + '?sort=-note')).toEqual({
    status: 200,
    body: { data: [data], page: { limit: 25, offset: 0, hasMore: false } },
  });
  expect(await call(scoped, 'GET', endpoint + '?filter.note=Alpha')).toEqual({
    status: 200,
    body: { data: [], page: { limit: 25, offset: 0, hasMore: false } },
  });
  expect(await call(scoped, 'PATCH', b, { note: 'denied' })).toEqual(denied);
  expect(await call(scoped, 'POST', b + '/cancel', { grams: 100 })).toEqual(denied);
  for (const [actor, query, error] of [
    [scoped, 'filter.status=cancelled', 'Unknown query field.'],
    [scoped, 'sort=status', 'Unknown query field.'],
    [reader, 'filter.internal_note=hidden', 'Unknown query field.'],
    [reader, 'sort=internal_note', 'Unknown query field.'],
    [reader, 'filter.cancel_count=1', 'Unsupported query field.'],
    [reader, 'sort=shipping_cents', 'Unsupported query field.'],
    [reader, 'filter.note=a&filter.note=b', 'Invalid query parameters.'],
    [reader, 'limit=1&limit=2', 'Invalid query parameters.'],
    [reader, 'limit=0', 'Invalid pagination.'],
    [reader, 'offset=-1', 'Invalid pagination.'],
    [reader, 'offset=9007199254740992', 'Invalid pagination.'],
  ] as const) {
    expect(await call(actor, 'GET', endpoint + '?' + query), query).toEqual({
      status: 400,
      body: { error },
    });
  }
  expect(await call(reader, 'GET', b + '?sort=note')).toEqual({
    status: 400,
    body: { error: 'Invalid query parameters.' },
  });
  for (const [method, path, body, error] of [
    ['PATCH', b, { internal_note: 'visible' }, 'Field cannot be written: internal_note'],
    ['PATCH', b, { status: 'cancelled' }, 'Field cannot be written: status'],
    ['PATCH', b, {}, 'Provide at least one writable field.'],
    ['POST', b + '/cancel', {}, 'Required field: grams'],
    ['POST', b + '/cancel', { grams: '100' }, 'Invalid value for grams.'],
    ['POST', b + '/cancel', { grams: 1.5 }, 'Invalid value for grams.'],
    ['POST', b + '/cancel', { grams: 2147483648 }, 'Invalid value for grams.'],
    ['POST', b + '/cancel', { grams: 100, extra: true }, 'Unknown field.'],
  ] as const) {
    expect(await call(editor, method, path, body), error).toEqual({ status: 400, body: { error } });
  }
  expect(await call(editor, 'PATCH', b, { note: alpha.note })).toEqual(conflict);
  await stored(admin, beta);
  expect(await call(editor, 'POST', b + '/cancel', { grams: -1 })).toEqual({
    status: 502,
    body: { error: 'Gateway worker stopped.' },
  });
  await stored(admin, beta);
}

async function selectableCrud(call: Call, actors: Tokens) {
  const { editorToken: editor, readerToken: reader, scopedToken: scoped } = actors;
  const path = '/api/items';
  expect(await call(scoped, 'GET', path)).toEqual(denied);
  const input = {
    title: 'Tea',
    ready: false,
    stock: -2147483648,
    stocked: '2026-01-02T00:15:30.456+05:30',
  };
  const created = await call(editor, 'POST', path, input);
  const { id } = (created.body as { data: { id: string } }).data;
  expect(id).toMatch(/^[0-9a-f-]{36}$/u);
  const item = { ...input, id, stocked: '2026-01-01T18:45:30.456Z' };
  expect(created).toEqual({ status: 201, body: { data: item } });
  expect(
    await call(reader, 'GET', path + '?filter.ready=false&filter.stock=-2147483648&sort=-stock'),
  ).toEqual({
    status: 200,
    body: { data: [item], page: { limit: 25, offset: 0, hasMore: false } },
  });
  const record = path + '/' + id;
  expect(await call(editor, 'PATCH', record, { stock: null })).toEqual({
    status: 200,
    body: { data: { ...item, stock: null } },
  });
  expect(await call(reader, 'DELETE', record)).toEqual(denied);
  expect(await call(reader, 'GET', record)).toEqual({
    status: 200,
    body: { data: { ...item, stock: null } },
  });
  expect(await call(editor, 'DELETE', record)).toEqual({ status: 204, body: null });
  expect(await call(reader, 'GET', record)).toEqual(missing);
}

async function simultaneous(admin: PgClient, orders: Orders) {
  const note = "चाय & coffee + '50%'";
  const { data: row } = await orders.create({ input: { note } });
  expect(row).toEqual(order(row.id, note));
  const expected = cancelled(order(row.id, note));
  // Hold the row until both requests are inside PostgreSQL, avoiding a scheduling race.
  await admin.query('BEGIN');
  let replies;
  try {
    await admin.query("SET LOCAL idle_in_transaction_session_timeout='8s'");
    await admin.query('SELECT id FROM srijika_data.orders WHERE id=$1 FOR UPDATE', [row.id]);
    const cancel = () => orders.cancel({ id: row.id, input: { grams: 100 } });
    replies = Promise.allSettled([cancel(), cancel()]);
    await vi.waitFor(
      async () => {
        await admin.query('SELECT pg_stat_clear_snapshot()');
        const waits = await admin.query<{ count: number }>(`
        SELECT COUNT(*)::int AS count FROM pg_stat_activity
        WHERE usename='orders_runtime' AND state='active' AND wait_event_type='Lock'
      `);
        expect(waits.rows[0]?.count).toBe(2);
      },
      { interval: 20, timeout: 3000 },
    );
  } finally {
    await admin.query('ROLLBACK');
  }
  for (const result of await replies) {
    expect(result).toEqual({ status: 'fulfilled', value: { data: expected } });
  }
  expect(await orders.read({ id: row.id })).toEqual({ data: expected });
  return expected;
}

const repo = fileURLToPath(new URL('../../../', import.meta.url));

it.each(['examples/rust-postgres', 'crates/backend-operations'])(
  'keeps %s modules within 28 nonblank lines',
  async (name) => {
    const dir = join(repo, name, 'src');
    const files = (await readdir(dir, { recursive: true })).filter((file) => file.endsWith('.rs'));
    expect(files.length).toBeGreaterThan(0);
    const counts = await Promise.all(
      files.map(async (file) => {
        const source = await readFile(join(dir, file), 'utf8');
        return { file, lines: source.split('\n').filter((line) => line.trim()).length };
      }),
    );
    expect(counts.filter(({ lines }) => lines > 28)).toEqual([]);
  },
);

it('checks Rust module ownership in the operations crate', async () => {
  // The storage crate sits outside this package. Analyze the exact source tree in isolation.
  const root = await realpath(await mkdtemp(join(tmpdir(), 'operations-src-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const dir = join(repo, 'crates/backend-operations');
  await cp(join(dir, 'src'), join(root, 'src'), { recursive: true });
  const settings = 'srijika.rust.json';
  await copyFile(join(dir, settings), join(root, settings));
  const result = await inspectBackendArchitecture(root, 'rust');
  expect(result.diagnostics.map((d) => [d.file, d.line, d.message])).toEqual([]);
  expect(result.files.map(({ path }) => path)).toContain('src/transaction.rs');
});

it.runIf(process.env['SRIJIKA_TEST_RUST'] === '1' && !!bin)(
  'checks the release Orders binary over HTTP and direct calls, then reads durable rows after restart',
  async () => {
    const work = await realpath(await mkdtemp(join(tmpdir(), 'rust-operations-')));
    onTestFinished(() => rm(work, { recursive: true, force: true }));
    const cwd = join(work, 'host');
    await mkdir(cwd);
    const [root, sdk] = await Promise.all([prepare(work), originalClient(work)]);
    await planBackendMigration(root, { target: 'rust' });
    const history = await readMigrations(root);
    const binary = await release(root, work);
    const actors = tokens();
    await withPostgres(work, bin!, async ({ admin, url, runtime }) => {
      await runBackendMigrations(root, 'apply', url);
      await admin.query(`
        GRANT USAGE ON SCHEMA srijika_data, srijika_meta TO orders_runtime;
        GRANT SELECT ON srijika_meta.migrations TO orders_runtime;
        GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA srijika_data TO orders_runtime;
      `);
      const config = { url: runtime, cwd, binary, tokens: actors };
      const rows: Order[] = [];
      await withOrders(config, 'http', async (call, baseUrl) => {
        await checkOrders({ ...actors, baseUrl, username: 'unused', password: randomUUID() });
        const orders = client(sdk, baseUrl, actors.editorToken);
        const { data } = await orders.list({ query: { sort: 'note' } });
        expect(data).toHaveLength(2);
        const [alpha, beta] = [data[0]!, data[1]!];
        expect(alpha).toEqual(cancelled(order(alpha.id, 'Alpha')));
        expect(beta).toEqual(order(beta.id, 'Beta updated'));
        await admin.query("UPDATE srijika_data.orders SET internal_note='staff only'");
        await parity(call, actors, admin, alpha, beta);
        await selectableCrud(call, actors);
        rows.push(alpha, beta, await simultaneous(admin, orders));
      });
      await withOrders(config, 'direct', async (call) => {
        await parity(call, actors, admin, rows[0]!, rows[1]!);
        await selectableCrud(call, actors);
      });
      await withOrders(config, 'http', async (_call, baseUrl) => {
        const orders = client(sdk, baseUrl, actors.readerToken);
        for (const expected of rows)
          expect(await orders.read({ id: expected.id })).toEqual({ data: expected });
        await expect(
          orders.update({ id: rows[1]!.id, input: { note: 'denied' } }),
        ).rejects.toMatchObject({ status: 403 });
      });
      expect(await readMigrations(root)).toEqual(history);
      expect((await runBackendMigrations(root, 'inspect', url)).pending).toEqual([]);
    });
  },
  540_000,
);
