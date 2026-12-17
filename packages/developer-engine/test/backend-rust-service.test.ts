import { existsSync } from 'node:fs';
import {
  appendFile,
  copyFile,
  cp,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, it, onTestFinished } from 'vitest';
import { exportBackend } from '../src/backend/export.js';
import { applyBackendGeneration, planBackendGeneration } from '../src/backend/generation.js';
import { rustGenerator } from '../src/backend/rust-generator.js';
import { build, standalone } from './rust-service.js';

const example = fileURLToPath(new URL('../../../examples/rust-orders/', import.meta.url));
const access = 'src/shared/access/mod.rs';
const cancel = 'src/features/orders/operations/cancel/mod.rs';
const resource = 'src/features/orders/orders.resource.ts';
const bindings = 'srijika.bindings.json';

async function project() {
  const work = await realpath(await mkdtemp(join(tmpdir(), 'rust-orders-')));
  onTestFinished(() => rm(work, { recursive: true, force: true }));
  const root = join(work, 'api');
  await cp(join(example, 'src'), join(root, 'src'), { recursive: true });
  await copyFile(join(example, bindings), join(root, bindings));
  const plan = () => planBackendGeneration(root, rustGenerator, 'rust');
  const apply = (id: string) => applyBackendGeneration(root, id, rustGenerator, 'rust');
  const read = (path: string) => readFile(join(root, path), 'utf8');
  async function edit(path: string, from: string, to: string) {
    const source = await read(path);
    expect(source).toContain(from);
    const changed = source.replace(from, to);
    await writeFile(join(root, path), changed);
    return changed;
  }
  async function expand() {
    const changed = await edit(
      cancel,
      'row.f_note = input.f_reason;',
      'row.f_note = format!("Review {}", input.f_reason);',
    );
    await edit(
      resource,
      'internal_note:',
      "currency: { type: 'text', writable: true },\n    internal_note:",
    );
    return changed;
  }
  return { work, root, plan, apply, read, edit, expand };
}

it('plans and regenerates a locked service without overwriting business logic or local edits', async () => {
  const { root, plan, apply, read, expand } = await project();
  const first = await plan();
  expect(existsSync(join(root, first.directory))).toBe(false);
  expect(first.manifest.target).toBe('rust');
  expect(await planBackendGeneration(root, rustGenerator)).toEqual(first);
  await expect(planBackendGeneration(root, rustGenerator, 'typescript')).rejects.toThrow(
    /--target rust/,
  );
  const paths = first.manifest.files.map((file) => file.path);
  expect(paths).toEqual(
    expect.arrayContaining([
      'Cargo.lock',
      'Cargo.toml',
      'src/main.rs',
      'src/lib.rs',
      'src/models.rs',
    ]),
  );
  expect(first.manifest.locations['orders/operation/cancel']).toMatchObject({ file: resource });
  expect(await apply(first.planId)).toEqual(first);
  const generated = join(root, first.directory);
  const models = await readFile(join(generated, 'src/models.rs'), 'utf8');
  expect(models).toContain('Action_cancel');
  expect(models).not.toMatch(/\b(axum|hyper|tokio|actix_web|hono)::/);
  const stable = await plan();
  expect(stable.changes.every((change) => change.kind === 'unchanged')).toBe(true);
  const edited = await expand();
  await expect(apply(stable.planId)).rejects.toThrow(/stale/i);
  const next = await plan();
  expect(next.changes).toContainEqual({ path: 'src/models.rs', kind: 'update' });
  await apply(next.planId);
  expect(await read(cancel)).toBe(edited);
  expect(await readFile(join(generated, 'src/models.rs'), 'utf8')).toContain('f_currency');
  const main = join(generated, 'src/main.rs');
  await appendFile(main, '\n// locally edited\n');
  const conflict = await plan();
  expect(conflict.changes.find((change) => change.path === 'src/main.rs')?.kind).toBe('conflict');
  await expect(apply(conflict.planId)).rejects.toThrow(/conflict/i);
  expect(await readFile(main, 'utf8')).toContain('// locally edited');
});

it.each([
  [access, 'identify'],
  [access, 'staff'],
  [cancel, 'cancel'],
] as const)('fails before writing a crate when %s no longer defines %s', async (file, symbol) => {
  const { root, plan, edit } = await project();
  await edit(file, 'fn ' + symbol + '(', 'fn absent(');
  await expect(plan()).rejects.toThrow('Missing implementation symbol ' + symbol);
  expect(existsSync(join(root, '.srijika'))).toBe(false);
});

it('reports a missing Rust action registration without trying another backend', async () => {
  const { root, plan, read } = await project();
  const config = JSON.parse(await read(bindings)) as {
    targets: { rust: { actions: Record<string, unknown> } };
  };
  delete config.targets.rust.actions['orders.cancel'];
  await writeFile(join(root, bindings), JSON.stringify(config));
  await expect(plan()).rejects.toThrow(/Missing rust binding for actions.orders.cancel/);
});

interface Input {
  note: string;
  paid?: boolean | null;
  amount?: number | null;
  placed?: string | null;
  currency?: string | null;
}
type Order = Input & { id: string };
type ResponseData = { data: Order };
interface Client {
  createClient(
    this: void,
    options: {
      baseUrl: string;
      headers: Record<string, string>;
      fetch: typeof fetch;
    },
  ): {
    orders: {
      create(args: { input: Input }): Promise<ResponseData>;
      update(args: { id: string; input: Partial<Input> }): Promise<ResponseData>;
      read(args: { id: string }): Promise<ResponseData>;
      list(args: {
        query: { 'filter.note'?: string; sort?: string; limit?: number; offset?: number };
      }): Promise<unknown>;
      cancel(args: { id: string; input: { reason: string } }): Promise<ResponseData>;
      delete(args: { id: string }): Promise<void>;
    };
  };
}

const headers = { authorization: 'Bearer demo' };
async function sdk(root: string) {
  const output = await exportBackend(root, undefined, { target: 'rust' });
  return (await import(pathToFileURL(join(root, output.directory, 'client.mjs')).href)) as Client;
}

async function exercise(root: string, target: string, folder: string) {
  const { createClient } = await sdk(root);
  await standalone(target, folder, async ({ fetch, send }) => {
    const baseUrl = 'https://orders.example';
    const { orders } = createClient({ baseUrl, fetch, headers });
    const guest = createClient({ baseUrl, fetch, headers: {} }).orders;
    const path = '/api/orders';
    const oversized = { note: 'x'.repeat(1024 * 1024) };
    expect((await send({ method: 'POST', path, headers, body: oversized })).status).toBe(413);
    await expect(guest.create({ input: { note: 'denied' } })).rejects.toMatchObject({
      status: 403,
    });
    for (const body of [
      {},
      { note: null },
      { note: 3 },
      { note: 'bad', paid: 1 },
      { note: 'bad', amount: 2147483648 },
      { note: 'bad', amount: -2147483649 },
      { note: 'bad', amount: '1' },
      { note: 'bad', amount: 2.5 },
      { note: 'bad', placed: 'invalid' },
      { note: 'bad', internal_note: 'private' },
      { note: 'bad', unknown: true },
    ]) {
      expect((await send({ method: 'POST', path, headers, body })).status).toBe(400);
    }
    for (const query of [
      'limit=101',
      'offset=-1',
      'limit=1&limit=2',
      'filter.internal_note=private',
    ]) {
      expect((await send({ method: 'GET', path: path + '?' + query, headers })).status).toBe(400);
    }
    expect(await orders.list({ query: {} })).toEqual({
      data: [],
      page: { limit: 25, offset: 0, hasMore: false },
    });
    for (const invalid of ['not-a-uuid', '00000000000000000000000000000000']) {
      expect((await send({ method: 'GET', path: path + '/' + invalid, headers })).status).toBe(400);
    }
    const { data: first } = await orders.create({ input: { note: 'A' } });
    const id = first.id;
    expect(first).toEqual({ id, note: 'A', amount: null, paid: null, placed: null });
    const note = 'चाय & coffee + 50% /?#';
    const input = {
      note,
      amount: -2147483648,
      paid: false,
      placed: '2026-01-02T00:15:30.456+05:30',
    };
    const { data: second } = await orders.create({ input });
    expect(second).toEqual({ ...input, id: second.id, placed: '2026-01-01T18:45:30.456Z' });
    expect(await orders.list({ query: { 'filter.note': note } })).toEqual({
      data: [second],
      page: { limit: 25, offset: 0, hasMore: false },
    });
    for (const [offset, item] of [first, second].entries()) {
      expect(await orders.list({ query: { sort: 'note', limit: 1, offset } })).toEqual({
        data: [item],
        page: { limit: 1, offset, hasMore: offset === 0 },
      });
    }
    await expect(guest.read({ id })).rejects.toMatchObject({ status: 403 });
    await expect(guest.cancel({ id, input: { reason: 'denied' } })).rejects.toMatchObject({
      status: 403,
    });
    expect(await orders.read({ id })).toEqual({ data: first });
    const patch = { paid: true, amount: 2147483647 };
    expect(await orders.update({ id, input: patch })).toEqual({ data: { ...first, ...patch } });
    const updated = { ...first, paid: true };
    expect(await orders.update({ id, input: { amount: null } })).toEqual({ data: updated });
    const item = path + '/' + id;
    expect((await send({ method: 'PATCH', path: item, headers, body: {} })).status).toBe(400);
    for (const body of [{}, { reason: false }, { reason: 'x', extra: true }]) {
      const rejected = await send({ method: 'POST', path: item + '/cancel', headers, body });
      expect(rejected.status).toBe(400);
    }
    expect(await orders.read({ id })).toEqual({ data: updated });
    expect(
      (await send({ method: 'POST', path: item + '/unknown', headers, body: {} })).status,
    ).toBe(404);
    const cancelled = { data: { ...updated, note: 'duplicate' } };
    expect(await orders.cancel({ id, input: { reason: 'duplicate' } })).toEqual(cancelled);
    expect(await orders.read({ id })).toEqual(cancelled);
    await expect(orders.delete({ id })).resolves.toBeUndefined();
    await expect(orders.read({ id })).rejects.toMatchObject({ status: 404 });
  });
}

it.runIf(process.env['SRIJIKA_TEST_RUST'] === '1')(
  'builds, serves the generated client without Node, rebuilds and rejects a wrong callback signature',
  async () => {
    const { root, work, plan, apply, edit, read, expand } = await project();
    const first = await plan();
    await apply(first.planId);
    const crate = join(root, first.directory);
    const target = join(work, 'target');
    expect(await build(crate, target)).toEqual({ status: 0, errors: [] });
    await exercise(root, target, join(work, 'clean'));
    const changed = await expand();
    await apply((await plan()).planId);
    expect(await read(cancel)).toBe(changed);
    expect(await build(crate, target, true)).toEqual({ status: 0, errors: [] });
    const { createClient } = await sdk(root);
    await standalone(target, join(work, 'regenerated'), async ({ fetch }) => {
      const { orders } = createClient({ baseUrl: 'https://orders.example', fetch, headers });
      const { data } = await orders.create({ input: { note: 'Lunch', currency: 'INR' } });
      expect(data.currency).toBe('INR');
      expect(await orders.cancel({ id: data.id, input: { reason: 'duplicate' } })).toEqual({
        data: { ...data, note: 'Review duplicate' },
      });
    });
    await edit(cancel, '_call: &crate::Call', '_call: &str');
    const result = await build(crate, target, true);
    expect(result.status).not.toBe(0);
    expect(
      result.errors.some(
        (e) => e.code === 'E0308' && e.files.some((path) => path.endsWith('src/lib.rs')),
      ),
    ).toBe(true);
  },
  300000,
);
