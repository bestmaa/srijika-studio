import { existsSync } from 'node:fs';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { buildHosts, checkHosts, withHost } from './go-http.js';
import { ordersProject, type Data, type Project } from './go-http-orders.js';
import { readWithHeaders, upload, type Host } from './rust-http.js';

const auth = { authorization: 'Bearer demo' };
const client = (url: string, init: RequestInit = {}) =>
  fetch(url, { headers: auth, ...init, signal: AbortSignal.timeout(6000), redirect: 'error' });

async function rejected(origin: string) {
  const url = origin + '/api/orders';
  async function check(address: string, code: number, error: string, init?: RequestInit) {
    const response = await client(address, init);
    expect(response.status, address).toBe(code);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('content-type')).toBe('application/json');
    expect(await response.json()).toEqual({ error });
  }
  await check(url + '/bad-id', 400, 'Invalid input.');
  await check(url + '?limit=0', 400, 'Invalid pagination.');
  await check(url + '?offset=-1', 400, 'Invalid pagination.');
  await check(url + '?limit=2&limit=4', 400, 'Invalid query parameters.');
  await check(url + '?filter.internal_note=secret', 400, 'Unknown query field.');
  await check(url + '/missing/route', 404, 'Unknown operation.');
  await check(origin + '/api/%6Frders', 404, 'Unknown operation.');
  await check(origin + '/api//orders', 404, 'Unknown operation.');
  await check(url, 405, 'Method not allowed.', { method: 'PUT' });
  expect((await client(url, { method: 'HEAD' })).status).toBe(405);
  const post = (body: string, type = 'application/json') => ({
    method: 'POST',
    headers: { ...auth, 'content-type': type },
    body,
  });
  await check(url, 400, 'Invalid input.', post('{"note":'));
  await check(url, 400, 'Invalid input.', post('{"note":"x","internal_note":"private"}'));
  await check(url, 415, 'Expected application/json.', post('{"note":"x"}', 'text/plain'));
  const max = 1024 * 1024;
  const exact = await client(
    url,
    post('{"note":"at limit"}'.padEnd(max, ' '), 'application/json; charset=utf-8'),
  );
  expect(exact.status).toBe(201);
  expect(await exact.json()).toHaveProperty('data.note', 'at limit');
  await check(url, 413, 'Request too large.', post('{}'.padEnd(max + 1, ' ')));
  const chunked = await upload(origin);
  expect(await chunked.finish('x'.repeat(max))).toBe(413);
}

async function rollback(
  host: Host,
  orders: Project['orders'],
  before: Data,
  reason: 'timeout' | 'disconnect',
) {
  const { id } = before.data;
  const controller = new AbortController();
  const pending = orders
    .cancel({ id, input: { reason }, signal: controller.signal })
    .catch((error: unknown) => error);
  const marker = (suffix: string) => join(host.directory, reason + '.' + suffix);
  await vi.waitFor(() => expect(existsSync(marker('started'))).toBe(true), {
    interval: 10,
    timeout: 3000,
  });
  if (reason === 'disconnect') {
    controller.abort();
    expect(await pending).toMatchObject({ name: 'AbortError' });
  } else {
    expect(await pending).toMatchObject({ status: 504, message: 'Request cancelled.' });
  }
  const observed = reason === 'disconnect' ? 'context canceled' : 'context deadline exceeded';
  await vi.waitFor(async () => expect(await readFile(marker('observed'), 'utf8')).toBe(observed), {
    interval: 10,
    timeout: 3000,
  });
  expect(await orders.read({ id })).toEqual(before);
}

async function operations(host: Host, project: Project) {
  const { orders, authorize } = project;
  project.connect(host.origin);
  const input = { note: 'चाय & coffee + 50% /?#', paid: false };
  await expect(orders.create({ input })).rejects.toMatchObject({ status: 403 });
  authorize(auth);
  const created = await orders.create({ input });
  const { id } = created.data;
  expect(created).toEqual({ data: { id, ...input, amount: null, placed: null } });
  expect(await orders.list({ query: { 'filter.note': input.note } })).toEqual({
    data: [created.data],
    page: { limit: 25, offset: 0, hasMore: false },
  });
  // A grant on the declared GET /api/orders/:id must never become a grant on all Orders URLs.
  authorize({ authorization: 'Bearer read' });
  expect(await orders.read({ id })).toEqual(created);
  const denied = { status: 403, message: 'Operation forbidden.' };
  await expect(orders.list({ query: {} })).rejects.toMatchObject(denied);
  await expect(orders.update({ id, input: { paid: true } })).rejects.toMatchObject(denied);
  await expect(orders.cancel({ id, input: { reason: 'deny' } })).rejects.toMatchObject(denied);
  await expect(orders.delete({ id })).rejects.toMatchObject(denied);
  expect(await orders.read({ id })).toEqual(created);
  const record = host.origin + '/api/orders/' + id;
  expect(
    await readWithHeaders(record, ['Authorization', 'Bearer demo', 'Authorization', 'Bearer demo']),
  ).toBe(400);
  authorize({ authorization: 'Bearer probe' });
  await expect(orders.read({ id })).rejects.toMatchObject(denied);
  expect(
    await readWithHeaders(record, [
      'Authorization',
      'Bearer probe',
      'Cookie',
      'theme=dark',
      'Cookie',
      'probe=demo',
    ]),
  ).toBe(200);
  authorize(auth);
  const updated = { data: { ...created.data, paid: true } };
  expect(await orders.update({ id, input: { paid: true } })).toEqual(updated);
  await rollback(host, orders, updated, 'timeout');
  await rollback(host, orders, updated, 'disconnect');
  const result = { data: { ...updated.data, note: 'duplicate' } };
  expect(await orders.cancel({ id, input: { reason: 'duplicate' } })).toEqual(result);
  expect(await orders.read({ id })).toEqual(result);
  await expect(orders.delete({ id })).resolves.toBeUndefined();
  await expect(orders.read({ id })).rejects.toMatchObject({ status: 404 });
}

async function limits(host: Host) {
  const { origin } = host;
  const status = async () => {
    const response = await client(origin + '/api/orders');
    await response.arrayBuffer();
    return response.status;
  };
  // Each 100 Continue confirms that one request holds a concurrency slot.
  const [first, second] = await Promise.all([upload(origin), upload(origin)]);
  expect(await status()).toBe(503);
  await first.disconnect();
  await vi.waitFor(async () => expect(await status()).toBe(200), { interval: 10, timeout: 1000 });
  expect(await second.finish('accepted')).toBe(201);
  const stalled = await upload(origin);
  expect(await stalled.status).toBe(504);
  expect(await status()).toBe(200);
  if (process.platform === 'win32') return;
  const draining = await upload(origin);
  await host.shutdown();
  expect(await draining.finish('drained')).toBe(201);
}

it('enforces source ownership and line budgets for both handwritten Go HTTP modules', checkHosts);

it.runIf(process.env['SRIJIKA_TEST_GO'] === '1')(
  'preserves identical permission keys, cancellation and graceful drain on net/http and Chi',
  async () => {
    const work = await realpath(await mkdtemp(join(tmpdir(), 'go-http-')));
    onTestFinished(() => rm(work, { recursive: true, force: true }));
    const project = await ordersProject(work);
    await buildHosts(work);
    for (const router of ['standard', 'chi'] as const) {
      await withHost(work, router, async (host) => {
        await rejected(host.origin);
        await operations(host, project);
        await limits(host);
      });
      await project.unchanged();
    }
  },
  420_000,
);
