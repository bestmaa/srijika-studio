import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Client as PgClient } from 'pg';
import { expect, onTestFinished, vi } from 'vitest';
import {
  planBackendMigration,
  readMigrations,
  runBackendMigrations,
} from '../src/backend/migrations.js';
import { cancelled, checkOrders, order } from './compatibility/orders.js';
import { withPostgres } from './rust-postgres.js';
import {
  bounded,
  originalClient,
  tokens,
  withOrders,
  type Call,
  type Client,
  type Order,
  type Tokens,
} from './rust-operations.js';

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
  const alias = '/api/tickets/' + beta.id;
  expect(await call('', 'GET', alias)).toEqual(denied);
  expect(await call(reader, 'GET', alias)).toEqual({ status: 200, body: { data: beta } });
  expect(await call(scoped, 'GET', alias)).toEqual({ status: 200, body: { data } });
  expect(await call(scoped, 'GET', '/api/tickets/' + alpha.id)).toEqual(missing);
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
  for (const [field, value] of [
    ['stock', 2147483648],
    ['ready', 'false'],
    ['stocked', '2026-02-29T12:00:00Z'],
    ['title', null],
  ] as const) {
    expect(await call(editor, 'PATCH', record, { [field]: value })).toEqual({
      status: 400,
      body: { error: 'Invalid value for ' + field + '.' },
    });
  }
  expect(await call(reader, 'GET', record)).toEqual({ status: 200, body: { data: item } });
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

async function directAction(call: Call, { editorToken: editor, readerToken: reader }: Tokens) {
  const note = "Counter + चाय & coffee '50%'";
  const created = await call(editor, 'POST', endpoint, { note });
  const { id } = (created.body as { data: Order }).data;
  expect(created).toEqual({ status: 201, body: { data: order(id, note) } });
  const path = endpoint + '/' + id;
  const expected = cancelled(order(id, note));
  const reply = { status: 200, body: { data: expected } };
  expect(await call(editor, 'POST', path + '/cancel', { grams: 100 })).toEqual(reply);
  expect(await call(editor, 'POST', path + '/cancel', { grams: 200 })).toEqual(reply);
  expect(await call(reader, 'GET', path)).toEqual(reply);
  expect(await call(reader, 'GET', endpoint + '?filter.note=' + encodeURIComponent(note))).toEqual({
    status: 200,
    body: { data: [expected], page: { limit: 25, offset: 0, hasMore: false } },
  });
  return expected;
}

async function waitForLocks(admin: PgClient, count: number) {
  await vi.waitFor(
    async () => {
      await admin.query('SELECT pg_stat_clear_snapshot()');
      const blocked = await admin.query<{ locking: boolean }>(`
        SELECT position('FOR UPDATE' in upper(query)) > 0 AS locking
        FROM pg_stat_activity
        WHERE usename='orders_runtime' AND state='active' AND wait_event_type='Lock'
      `);
      expect(blocked.rows).toHaveLength(count);
      expect(blocked.rows.every((row) => row.locking)).toBe(true);
    },
    { interval: 20, timeout: 3000 },
  );
}

async function holdRow<T>(admin: PgClient, id: string, run: () => Promise<T>) {
  await admin.query('BEGIN');
  try {
    await admin.query("SET LOCAL idle_in_transaction_session_timeout='8s'");
    await admin.query('SELECT id FROM srijika_data.orders WHERE id=$1 FOR UPDATE', [id]);
    return await run();
  } finally {
    await admin.query('ROLLBACK');
  }
}

async function disconnect(admin: PgClient, baseUrl: string, token: string, row: Order) {
  await holdRow(admin, row.id, async () => {
    const controller = new AbortController();
    const request = fetch(baseUrl + endpoint + '/' + row.id + '/cancel', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ grams: 100 }),
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
      redirect: 'error',
    });
    const outcome = Promise.allSettled([request]);
    try {
      await waitForLocks(admin, 1);
    } finally {
      controller.abort();
    }
    expect(await outcome).toMatchObject([{ status: 'rejected', reason: { name: 'AbortError' } }]);
    await waitForLocks(admin, 0);
  });
  await stored(admin, row);
}

async function simultaneous(admin: PgClient, orders: Orders) {
  const note = "चाय & coffee + '50%'";
  const { data: row } = await orders.create({ input: { note } });
  expect(row).toEqual(order(row.id, note));
  const expected = cancelled(order(row.id, note));
  // Wait for both callers to request a row lock before letting either one proceed.
  const cancel = () => orders.cancel({ id: row.id, input: { grams: 100 } });
  const { replies } = await holdRow(admin, row.id, async () => {
    const replies = Promise.allSettled([cancel(), cancel()]);
    await waitForLocks(admin, 2);
    return { replies };
  });
  for (const result of await replies) {
    expect(result).toEqual({ status: 'fulfilled', value: { data: expected } });
  }
  expect(await orders.read({ id: row.id })).toEqual({ data: expected });
  return expected;
}

export async function verifyOperations(
  target: 'go' | 'rust',
  bin: string,
  prepare: (work: string) => Promise<string>,
  release: (root: string, work: string) => Promise<string>,
  verifyAliases?: (call: Call, actors: Tokens, row: Order) => Promise<void>,
) {
  const work = await realpath(await mkdtemp(join(tmpdir(), target + '-operations-')));
  onTestFinished(() => rm(work, { recursive: true, force: true }));
  const cwd = join(work, 'host');
  await mkdir(cwd);
  const [root, sdk] = await Promise.all([prepare(work), originalClient(work)]);
  await planBackendMigration(root, { target });
  const history = await readMigrations(root);
  const binary = await release(root, work);
  const actors = tokens();
  await withPostgres(work, bin, async ({ admin, url, runtime }) => {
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
      await verifyAliases?.(call, actors, beta);
      await selectableCrud(call, actors);
      if (target === 'go') await disconnect(admin, baseUrl, actors.editorToken, beta);
      rows.push(alpha, beta, await simultaneous(admin, orders));
    });
    await withOrders(config, 'direct', async (call) => {
      await parity(call, actors, admin, rows[0]!, rows[1]!);
      await verifyAliases?.(call, actors, rows[1]!);
      await selectableCrud(call, actors);
      rows.push(await directAction(call, actors));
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
}
