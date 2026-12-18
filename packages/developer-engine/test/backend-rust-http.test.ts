import { existsSync } from 'node:fs';
import { copyFile, cp, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, it, onTestFinished, vi } from 'vitest';
import { exportBackend } from '../src/backend/export.js';
import { applyBackendGeneration, planBackendGeneration } from '../src/backend/generation.js';
import { rustGenerator } from '../src/backend/rust-generator.js';
import {
  buildHosts,
  checkHostBudget,
  readWithHeaders,
  upload,
  withHost,
  type Host,
} from './rust-http.js';

const source = fileURLToPath(new URL('../../../examples/rust-orders/', import.meta.url));
const access = 'src/shared/access/mod.rs';
const cancel = 'src/features/orders/operations/cancel/mod.rs';
const auth = { authorization: 'Bearer demo' };
const probe = `    if credential == "Bearer probe" && request.headers.get("cookie").is_some_and(|v| v == "theme=dark; probe=demo") {
        return Some("staff".to_owned());
    }
`;
const pause = `    let reason = &input.f_reason;
    if reason == "timeout" || reason == "disconnect" {
        std::fs::write(format!("{reason}.started"), "").unwrap();
        let release = format!("{reason}.release");
        for _ in 0..500 {
            if std::path::Path::new(&release).exists() { break; }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        std::fs::write(format!("{reason}.finished"), "").unwrap();
    }
`;

async function project(work: string) {
  const root = join(work, 'rust-orders');
  await cp(join(source, 'src'), join(root, 'src'), { recursive: true });
  const bindings = 'srijika.bindings.json';
  await copyFile(join(source, bindings), join(root, bindings));
  async function instrument(file: string, needle: string, extra: string) {
    const path = join(root, file);
    const before = await readFile(path, 'utf8');
    expect(before).toContain(needle);
    const after = before.replace(needle, extra + needle);
    await writeFile(path, after);
    return after;
  }
  const callbacks = await Promise.all([
    instrument(access, '    (credential ==', probe),
    instrument(cancel, '    row.f_note =', pause),
  ]);
  const plan = await planBackendGeneration(root, rustGenerator, 'rust');
  await applyBackendGeneration(root, plan.planId, rustGenerator, 'rust');
  const { directory } = await exportBackend(root, undefined, { target: 'rust' });
  const sdk = (await import(pathToFileURL(join(root, directory, 'client.mjs')).href)) as Client;
  return {
    sdk,
    unchanged: async () => {
      expect(
        await Promise.all([access, cancel].map((name) => readFile(join(root, name), 'utf8'))),
      ).toEqual(callbacks);
    },
  };
}

interface Data {
  data: { id: string; note: string };
}
interface Orders {
  create(args: { input: { note: string; paid: boolean } }): Promise<Data>;
  read(args: { id: string }): Promise<Data>;
  list(args: { query: { 'filter.note': string } }): Promise<unknown>;
  update(args: { id: string; input: { paid: boolean } }): Promise<Data>;
  delete(args: { id: string }): Promise<void>;
  cancel(args: { id: string; input: { reason: string }; signal?: AbortSignal }): Promise<Data>;
}
interface Client {
  createClient(options: { baseUrl: string; headers: () => HeadersInit; fetch: typeof fetch }): {
    orders: Orders;
  };
}

const bounded: typeof fetch = (input, init) => {
  const timeout = AbortSignal.timeout(5000);
  return fetch(input, {
    ...init,
    signal: init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
    redirect: 'error',
  });
};

function status(origin: string) {
  // The idle header timeout and stalled upload deadline expire together.
  // Probe admission on a fresh connection while Fetch retires its idle sockets.
  return readWithHeaders(origin + '/api/orders', ['Authorization', auth.authorization]);
}

async function errors(origin: string) {
  const url = origin + '/api/orders';
  async function reject(body: string, code: number, type = 'application/json') {
    const response = await bounded(url, {
      method: 'POST',
      headers: { ...auth, 'content-type': type },
      body,
    });
    expect(response.status).toBe(code);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('content-type')).toBe('application/json');
    const data = (await response.json()) as Record<string, unknown>;
    expect(Object.keys(data)).toEqual(['error']);
    expect(data['error']).toEqual(expect.any(String));
  }
  await reject('{"note":', 400);
  await reject('{"note":"x","internal_note":"private"}', 400);
  await reject('{"note":"x"}', 415, 'text/plain');
  const max = 1024 * 1024;
  const exact = await bounded(url, {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json; charset=utf-8' },
    body: '{"note":"at limit"}'.padEnd(max, ' '),
  });
  expect(exact.status).toBe(201);
  expect(await exact.json()).toHaveProperty('data.note', 'at limit');
  for (let i = 0; i < 4; i++) await reject('{}'.padEnd(max + 1 + i, ' '), 413);
  const chunked = await upload(origin);
  expect(await chunked.finish('x'.repeat(max))).toBe(413);
}

async function rollback(
  host: Host,
  orders: Orders,
  before: Data,
  reason: 'timeout' | 'disconnect',
) {
  const id = before.data.id;
  const controller = new AbortController();
  const result = orders
    .cancel({ id, input: { reason }, signal: controller.signal })
    .catch((error: unknown) => error);
  const marker = (event: string) => join(host.directory, reason + '.' + event);
  const wait = (event: string) =>
    vi.waitFor(() => expect(existsSync(marker(event))).toBe(true), { interval: 10, timeout: 3000 });
  try {
    await wait('started');
    if (reason === 'disconnect') {
      controller.abort();
      expect(await result).toMatchObject({ name: 'AbortError' });
    } else {
      expect(await result).toMatchObject({ status: 504 });
    }
    // The worker still holds one permit after the client has stopped waiting.
    const pending = await upload(host.origin);
    expect(await status(host.origin)).toBe(503);
    await pending.disconnect();
    expect(existsSync(marker('finished'))).toBe(false);
  } finally {
    await writeFile(marker('release'), '');
  }
  await wait('finished');
  expect(await orders.read({ id })).toEqual(before);
}

async function operations(host: Host, sdk: Client) {
  let headers: HeadersInit = {};
  const { orders } = sdk.createClient({
    baseUrl: host.origin,
    headers: () => headers,
    fetch: bounded,
  });
  const input = { note: 'चाय & coffee + 50%', paid: false };
  await expect(orders.create({ input })).rejects.toMatchObject({ status: 403 });
  headers = auth;
  const created = await orders.create({ input });
  const { id } = created.data;
  expect(created).toEqual({ data: { id, ...input, placed: null, amount: null } });
  expect(await orders.list({ query: { 'filter.note': input.note } })).toEqual({
    data: [created.data],
    page: { limit: 25, offset: 0, hasMore: false },
  });
  headers = { authorization: 'Bearer probe' };
  await expect(orders.read({ id })).rejects.toMatchObject({ status: 403 });
  const address = host.origin + '/api/orders/' + id;
  expect(
    await readWithHeaders(address, [
      'Authorization',
      'Bearer demo',
      'Authorization',
      'Bearer demo',
    ]),
  ).toBe(400);
  expect(
    await readWithHeaders(address, [
      'Authorization',
      'Bearer probe',
      'Cookie',
      'theme=dark',
      'Cookie',
      'probe=demo',
    ]),
  ).toBe(200);
  headers = { cookie: 'theme=dark; probe=demo' };
  await expect(orders.cancel({ id, input: { reason: 'denied' } })).rejects.toMatchObject({
    status: 403,
  });
  await expect(orders.delete({ id })).rejects.toMatchObject({ status: 403 });
  headers = auth;
  const updated = { data: { ...created.data, paid: true } };
  expect(await orders.update({ id, input: { paid: true } })).toEqual(updated);
  await rollback(host, orders, updated, 'timeout');
  await rollback(host, orders, updated, 'disconnect');
  const cancelled = { data: { ...updated.data, note: 'duplicate' } };
  expect(await orders.cancel({ id, input: { reason: 'duplicate' } })).toEqual(cancelled);
  expect(await orders.read({ id })).toEqual(cancelled);
  await expect(orders.delete({ id })).resolves.toBeUndefined();
  await expect(orders.read({ id })).rejects.toMatchObject({ status: 404 });
}

async function limits(host: Host) {
  const { origin } = host;
  const [first, second] = await Promise.all([upload(origin), upload(origin)]);
  expect(await status(origin)).toBe(503);
  await first.disconnect();
  await vi.waitFor(async () => expect(await status(origin)).toBe(200), {
    interval: 10,
    timeout: 750,
  });
  expect(await second.finish('accepted')).toBe(201);
  const stalled = await upload(origin);
  expect(await stalled.status).toBe(504);
  expect(await status(origin)).toBe(200);
  if (process.platform === 'win32') return;
  const draining = await upload(origin);
  await host.shutdown();
  expect(await draining.finish('drained')).toBe(201);
}

it('keeps the handwritten Rust HTTP modules within 28 nonblank lines', checkHostBudget);

it.runIf(process.env['SRIJIKA_TEST_RUST'] === '1')(
  'exercises the same Orders service on Axum and Hyper including cancellation and graceful drain',
  async () => {
    const work = await realpath(await mkdtemp(join(tmpdir(), 'rust-http-')));
    onTestFinished(() => rm(work, { recursive: true, force: true }));
    const { sdk, unchanged } = await project(work);
    await buildHosts(work);
    for (const router of ['axum', 'hyper'] as const) {
      await withHost(work, router, async (host) => {
        await errors(host.origin);
        await operations(host, sdk);
        await limits(host);
      });
      await unchanged();
    }
  },
  420000,
);
