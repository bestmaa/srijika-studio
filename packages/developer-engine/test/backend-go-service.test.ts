import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import {
  appendFile,
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { expect, it, onTestFinished } from 'vitest';
import errors from '../../../examples/go-prototype/fixtures/errors.json';
import examples from '../../../examples/go-prototype/fixtures/success.json';
import { exportBackend } from '../src/backend/export.js';
import { applyBackendGeneration, planBackendGeneration } from '../src/backend/generation.js';
import { goGenerator } from '../src/backend/go-generator.js';
import { inspectBackendIR, serializeBackendIR } from '../src/backend/ir.js';
import { standalone } from './rust-service.js';

const example = fileURLToPath(new URL('../../../examples/go-orders/', import.meta.url));
const reference = fileURLToPath(new URL('../../../examples/rust-orders/', import.meta.url));
const access = 'src/shared/access/access.go';
const cancel = 'src/features/orders/operations/cancel/cancel.go';
const resource = 'src/features/orders/orders.resource.ts';
const bindings = 'srijika.bindings.json';
const models = 'model/models.go';
const main = 'cmd/srijika-service/main.go';
const headers = { authorization: 'Bearer demo' };
const path = '/api/orders';

async function project() {
  const work = await realpath(await mkdtemp(join(tmpdir(), 'go-orders-')));
  onTestFinished(() => rm(work, { recursive: true, force: true }));
  const root = join(work, 'api');
  await mkdir(root);
  await Promise.all([
    cp(join(example, 'src'), join(root, 'src'), { recursive: true }),
    copyFile(join(example, bindings), join(root, bindings)),
    copyFile(join(example, 'go.mod'), join(root, 'go.mod')),
  ]);
  const plan = () => planBackendGeneration(root, goGenerator, 'go');
  const apply = (id: string) => applyBackendGeneration(root, id, goGenerator, 'go');
  const read = (file: string) => readFile(join(root, file), 'utf8');
  async function edit(file: string, from: string, to: string) {
    const source = await read(file);
    expect(source).toContain(from);
    const changed = source.replace(from, to);
    await writeFile(join(root, file), changed);
    return changed;
  }
  async function rename() {
    await edit(resource, 'amount:', 'subtotal:');
    return edit(
      cancel,
      'row.F_note = input.F_reason',
      [
        'row.F_note = "Review " + input.F_reason',
        '\tif input.F_reason == "locked" {',
        '\t\treturn row, model.ErrConflict',
        '\t}',
      ].join('\n'),
    );
  }
  return { work, root, plan, apply, read, edit, rename };
}

it('derives a typed Go module from the Rust Orders contract without touching handwritten hooks', async () => {
  const { root, plan, apply, read, rename } = await project();
  const [rust, go, first] = await Promise.all([
    inspectBackendIR(reference, 'rust'),
    inspectBackendIR(root, 'go'),
    plan(),
  ]);
  expect(rust.diagnostics).toEqual([]);
  expect(go.diagnostics).toEqual([]);
  expect(serializeBackendIR(go.ir!)).toBe(serializeBackendIR(rust.ir!));
  expect(first.directory).toBe('.srijika/generated/backend/go');
  expect(existsSync(join(root, first.directory))).toBe(false);
  expect(first.manifest.target).toBe('go');
  expect(await planBackendGeneration(root, goGenerator)).toEqual(first);
  await expect(planBackendGeneration(root, goGenerator, 'rust')).rejects.toThrow(/--target go/);
  expect(first.manifest.files.map((file) => file.path)).toEqual(
    expect.arrayContaining(['go.mod', main, models, 'bindings.go']),
  );
  expect(first.manifest.locations['orders/operation/cancel']).toMatchObject({ file: resource });
  expect(await apply(first.planId)).toEqual(first);
  const generated = (file: string) => read(join(first.directory, file));
  const types = await generated(models);
  for (const name of ['Row_orders', 'Create_orders', 'Update_orders', 'Action_orders_cancel'])
    expect(types).toContain('type ' + name + ' struct');
  expect(types).toMatch(/\bF_amount\s+\*int32\b/u);
  expect(types).toMatch(/\bF_paid\s+\*bool\b/u);
  expect(types).toMatch(/\bF_placed\s+\*string\b/u);
  expect(await generated('bindings.go')).toContain('orders.cancel');
  const stable = await plan();
  expect(stable.changes.every((change) => change.kind === 'unchanged')).toBe(true);
  const changed = await rename();
  await expect(apply(stable.planId)).rejects.toThrow(/stale/i);
  const next = await plan();
  expect(next.changes).toContainEqual({ path: models, kind: 'update' });
  await apply(next.planId);
  expect(await read(cancel)).toBe(changed);
  expect(await generated(models)).toContain('F_subtotal');
  expect(await generated(models)).not.toContain('F_amount');
  const edited = join(root, first.directory, main);
  await appendFile(edited, '\n// local edit\n');
  const conflict = await plan();
  expect(conflict.changes.find((change) => change.path === main)?.kind).toBe('conflict');
  await expect(apply(conflict.planId)).rejects.toThrow(/conflict/i);
  expect(await generated(main)).toContain('// local edit');
  expect(await read(cancel)).toBe(changed);
});

it.each([
  [access, 'Identify'],
  [access, 'Staff'],
  [cancel, 'Cancel'],
] as const)(
  'refuses a missing Go callback in %s for %s before writing output',
  async (file, name) => {
    const { root, plan, edit } = await project();
    await edit(file, 'func ' + name + '(', 'func Missing(');
    await expect(plan()).rejects.toThrow('Missing implementation symbol ' + name);
    expect(existsSync(join(root, '.srijika'))).toBe(false);
  },
);

it('rejects a hook that is inactive under the selected build tags', async () => {
  const { edit, plan } = await project();
  await edit(cancel, 'package cancel', '//go:build omitted\n\npackage cancel');
  await expect(plan()).rejects.toThrow(/active, exported Go binding/);
});

it('rejects an unregistered Go operation instead of falling back to another runtime', async () => {
  const { root, plan, read } = await project();
  const config = JSON.parse(await read(bindings)) as {
    targets: { go: { actions: Record<string, unknown> } };
  };
  delete config.targets.go.actions['orders.cancel'];
  await writeFile(join(root, bindings), JSON.stringify(config));
  await expect(plan()).rejects.toThrow(/Missing go binding for actions.orders.cancel/);
});

it('checks all handwritten Go owners and rejects the 29th meaningful line before apply', async () => {
  const { root, plan, apply, read } = await project();
  const file = join(root, cancel);
  const active = (await read(cancel)).split('\n').filter((line) => line.trim()).length;
  await appendFile(file, '\n// extra lines\n\n' + 'const _ = 1\n'.repeat(28 - active));
  const accepted = await plan();
  await appendFile(file, 'const _ = 2\n');
  await expect(apply(accepted.planId)).rejects.toThrow(/28 meaningful lines/);
  expect(existsSync(join(root, accepted.directory))).toBe(false);
  await writeFile(file, await readFile(join(example, cancel)));
  const sibling = join(root, 'src/features/payments');
  await mkdir(sibling);
  await writeFile(
    join(sibling, 'pay.go'),
    'package payments\nimport _ "example.org/orders/src/features/orders/operations/cancel"\n',
  );
  await expect(plan()).rejects.toThrow(/private owner|backend\/import/);
});

interface Input {
  note: string;
  amount?: number | null;
  subtotal?: number | null;
  paid?: boolean | null;
  placed?: string | null;
}
type Order = Input & { id: string };
type ResponseData = { data: Order };
interface Client {
  createClient(
    this: void,
    options: { baseUrl: string; headers: HeadersInit; fetch: typeof fetch },
  ): {
    orders: {
      create(args: { input: Input }): Promise<ResponseData>;
      read(args: { id: string }): Promise<ResponseData>;
      list(args: {
        query: { 'filter.note'?: string; sort?: string; limit?: number; offset?: number };
      }): Promise<unknown>;
      update(args: { id: string; input: Partial<Input> }): Promise<ResponseData>;
      cancel(args: { id: string; input: { reason: string } }): Promise<ResponseData>;
      delete(args: { id: string }): Promise<void>;
    };
  };
}

async function sdk(root: string) {
  const { directory } = await exportBackend(root, undefined, { target: 'go' });
  return (await import(pathToFileURL(join(root, directory, 'client.mjs')).href)) as Client;
}

function go(module: string, args: string[], command: 'go' | 'gofmt' = 'go') {
  const keys = [
    'HOME',
    'USERPROFILE',
    'PATH',
    'SYSTEMROOT',
    'TMP',
    'TEMP',
    'GOROOT',
    'GOCACHE',
    'LOCALAPPDATA',
  ];
  return promisify(execFile)(command, args, {
    cwd: module,
    env: {
      ...Object.fromEntries(keys.map((key) => [key, process.env[key]])),
      CGO_ENABLED: '0',
      GOWORK: 'off',
      GOENV: 'off',
      GOTOOLCHAIN: 'local',
      GOPROXY: 'off',
      GOSUMDB: 'off',
    },
    timeout: 180_000,
  });
}

async function build(module: string, target: string) {
  const name = process.platform === 'win32' ? 'srijika-service.exe' : 'srijika-service';
  // Reuse the standalone NDJSON transport and its isolated launch directory.
  const out = join(target, 'debug');
  await mkdir(out, { recursive: true });
  return go(module, [
    'build',
    '-mod=readonly',
    '-trimpath',
    '-o',
    join(out, name),
    './cmd/srijika-service',
  ]);
}

const roundTrip = `package contract

import (
    "encoding/json"
    "testing"
    "srijika.local/service/model"
)

func TestInputs(t *testing.T) {
    raw := \`{"amount":null,"note":"x","paid":false}\`
    var input model.Create_orders
    if err := json.Unmarshal([]byte(raw), &input); err != nil { t.Fatal(err) }
    if input.F_placed.Present || !input.F_amount.Present || input.F_amount.Value != nil ||
        !input.F_paid.Present || input.F_paid.Value == nil || *input.F_paid.Value {
        t.Fatal("Lost the distinction between absent, null and false")
    }
    if got, err := json.Marshal(input); err != nil || string(got) != raw {
        t.Fatal("Create input did not round-trip")
    }
    zero := int32(0)
    patch := model.Update_orders{F_amount: model.Input[int32]{Present: true, Value: &zero}}
    if got, err := json.Marshal(patch); err != nil || string(got) != \`{"amount":0}\` {
        t.Fatal("Update should emit only the explicit zero")
    }
}
`;

const rollback = `package contract

import (
    "context"
    "testing"
    "srijika.local/service"
    "srijika.local/service/model"
)

func TestTypedHeaders(t *testing.T) {
    s := service.New(service.NewMemory())
    headers := map[string]string{"Authorization": "Bearer demo"}
    req := model.Request{Method:"GET", Path:"/api/orders", Headers:headers}
    if s.Dispatch(context.Background(), req).Status != 200 || headers["Authorization"] != "Bearer demo" {
        t.Fatal("Expected normalized credentials without altering caller headers")
    }
    headers["authorization"] = "Bearer other"
    if s.Dispatch(context.Background(), req).Status != 400 { t.Fatal("Expected duplicate rejection") }
}

func TestRollback(t *testing.T) {
    db, ctx := service.NewMemory(), context.Background()
    saved := service.Row{"note": "initial"}
    seed := func(rows service.Rows) error { rows["id"] = saved; return nil }
    if err := db.Transaction(ctx, "orders", seed); err != nil { t.Fatal(err) }
    saved["note"] = "changed after commit"
    edit := func(rows service.Rows) error {
        if rows["id"]["note"] != "initial" { t.Fatal("Unexpected mutation") }
        rows["id"]["note"] = "pending"
        return model.ErrConflict
    }
    if err := db.Transaction(ctx, "orders", edit); err != model.ErrConflict { t.Fatal(err) }
    pending, cancel := context.WithCancel(ctx)
    defer cancel()
    if err := db.Transaction(pending, "orders", func(rows service.Rows) error {
        edit(rows)
        cancel()
        return nil
    }); err != context.Canceled { t.Fatal(err) }
    if err := db.Transaction(ctx, "orders", edit); err != model.ErrConflict { t.Fatal(err) }
}
`;

async function exercise(root: string, target: string, dir: string) {
  const { createClient } = await sdk(root);
  await standalone(target, dir, async ({ send, fetch }) => {
    const options = { baseUrl: 'https://orders.example', fetch };
    const { orders } = createClient({ ...options, headers });
    const { orders: guest } = createClient({ ...options, headers: {} });
    expect(await send({ method: 'POST', path, body: examples[0]!.input })).toEqual(
      errors.forbidden,
    );
    expect(
      await send({ method: 'GET', path: path + '/11111111-1111-4111-8111-111111111111', headers }),
    ).toEqual(errors.missing);
    const direct = { method: 'GET', path, headers: { Authorization: headers.authorization } };
    expect((await send(direct)).status).toBe(200);
    expect(await send({ ...direct, headers: { ...direct.headers, ...headers } })).toEqual(
      errors.invalid,
    );
    const tooLarge = { note: 'x'.repeat(1024 * 1024) };
    expect((await send({ method: 'POST', path, headers, body: tooLarge })).status).toBe(413);
    const unknown = { method: 'POST', path, headers, body: examples[0]!.input, extra: true };
    expect(await send(unknown)).toEqual(errors.invalid);
    for (const { input } of errors.invalidWrites)
      expect(await send({ method: 'POST', path, headers, body: input })).toEqual(errors.invalid);
    for (const query of [
      'limit=101',
      'limit=1&limit=2',
      'offset=-1',
      'filter.internal_note=secret',
    ])
      expect((await send({ method: 'GET', path: path + '?' + query, headers })).status).toBe(400);
    expect((await send({ method: 'GET', path: path + '/not-a-uuid', headers })).status).toBe(400);
    expect(await orders.list({ query: {} })).toEqual({
      data: [],
      page: { limit: 25, offset: 0, hasMore: false },
    });
    const rows: Order[] = [];
    for (const { input, body } of examples) {
      const { data } = await orders.create({ input });
      expect(data.id).toMatch(/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/u);
      expect({ data: { ...data, id: '$id' } }).toEqual(body);
      expect(await orders.read({ id: data.id })).toEqual({ data });
      rows.push(data);
    }
    expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length);
    const first = rows[0]!;
    expect(await orders.list({ query: { 'filter.note': first.note } })).toEqual({
      data: [first],
      page: { limit: 25, offset: 0, hasMore: false },
    });
    expect(await orders.list({ query: { sort: 'note', limit: 1, offset: 1 } })).toEqual({
      data: [rows[1]],
      page: { limit: 1, offset: 1, hasMore: true },
    });
    const { id } = first;
    await expect(guest.read({ id })).rejects.toMatchObject({ status: 403 });
    await expect(guest.cancel({ id, input: { reason: 'denied' } })).rejects.toMatchObject({
      status: 403,
    });
    const updated = { ...first, amount: null };
    expect(await orders.update({ id, input: { amount: null } })).toEqual({ data: updated });
    const item = path + '/' + id;
    for (const body of [{}, { internal_note: 'private' }, { amount: true }])
      expect((await send({ method: 'PATCH', path: item, headers, body })).status).toBe(400);
    for (const body of [{}, { reason: false }, { reason: 'x', extra: true }])
      expect((await send({ method: 'POST', path: item + '/cancel', headers, body })).status).toBe(
        400,
      );
    expect(await orders.read({ id })).toEqual({ data: updated });
    const result = { data: { ...updated, note: 'duplicate' } };
    expect(await orders.cancel({ id, input: { reason: 'duplicate' } })).toEqual(result);
    expect(await orders.read({ id })).toEqual(result);
    await expect(orders.delete({ id })).resolves.toBeUndefined();
    await expect(orders.read({ id })).rejects.toMatchObject({ status: 404 });
  });
}

it.runIf(process.env['SRIJIKA_TEST_GO'] === '1')(
  'builds a standalone Go service offline and exercises the public client before and after a field rename',
  async () => {
    const { work, root, plan, apply, read, rename, edit } = await project();
    const first = await plan();
    await apply(first.planId);
    const module = join(root, first.directory);
    const target = join(work, 'target');
    await build(module, target);
    expect((await go(root, ['-l', 'src'], 'gofmt')).stdout).toBe('');
    await go(module, ['vet', '-mod=readonly', './...', 'example.org/orders/...']);
    const check = join(work, 'inputs_test.go');
    const memory = join(work, 'memory_test.go');
    await Promise.all([writeFile(check, roundTrip), writeFile(memory, rollback)]);
    await go(module, ['test', '-mod=readonly', '-trimpath', check, memory]);
    await exercise(root, target, join(work, 'clean'));
    const changed = await rename();
    await apply((await plan()).planId);
    expect(await read(cancel)).toBe(changed);
    await build(module, target);
    const { createClient } = await sdk(root);
    await standalone(target, join(work, 'regenerated'), async ({ fetch, send }) => {
      const { orders } = createClient({ baseUrl: 'https://orders.example', fetch, headers });
      const input = { note: 'Lunch', subtotal: 125 };
      const { data } = await orders.create({ input });
      expect(data).toEqual({ ...input, id: data.id, paid: null, placed: null });
      await expect(
        orders.cancel({ id: data.id, input: { reason: 'locked' } }),
      ).rejects.toMatchObject({
        status: 409,
        message: 'Conflict.',
      });
      expect(await orders.read({ id: data.id })).toEqual({ data });
      expect(await orders.cancel({ id: data.id, input: { reason: 'duplicate' } })).toEqual({
        data: { ...data, note: 'Review duplicate' },
      });
      expect(
        await send({ method: 'POST', path, headers, body: { note: 'old', amount: 1 } }),
      ).toEqual(errors.invalid);
    });
    await edit(cancel, '_ model.Call', '_ string');
    const failure: unknown = await build(module, target).catch((error: unknown) => error);
    expect(failure).toMatchObject({ code: 1 });
    expect(failure).toHaveProperty('stderr', expect.stringContaining('bindings.go'));
  },
  420_000,
);
