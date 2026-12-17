import { createHash } from 'node:crypto';
import {
  link,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ts from 'typescript';
import { expect, it, onTestFinished, vi } from 'vitest';
import { initializeBackend } from '../src/backend/database.js';
import {
  applyBackendGeneration,
  planBackendGeneration,
  type BackendGenerator,
} from '../src/backend/generation.js';

const directory = '.srijika/generated/backend/typescript';
const orders = `export default {
  id: 'orders',
  fields: { id: { type: 'uuid', primary: true } },
  operations: { read: { policy: 'staff' }, cancel: { policy: 'staff' } },
} as const;
`;
const expanded = orders.replace('fields: {', "fields: { note: { type: 'text', writable: true },");
const handwritten = 'export function cancel() { return "pending"; }\n';

async function temporaryRoot() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'srijika-generation-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  return root;
}

async function project() {
  const root = await temporaryRoot();
  await initializeBackend(root, 'sqlite');
  const folder = join(root, 'src/features/orders');
  const schema = join(folder, 'orders.resource.ts');
  const action = join(folder, 'operations/cancel/cancel.action.ts');
  await mkdir(join(folder, 'operations/cancel'), { recursive: true });
  await Promise.all([writeFile(schema, orders), writeFile(action, handwritten)]);
  return { root, schema, action, output: join(root, directory) };
}

async function generate(root: string) {
  const plan = await planBackendGeneration(root);
  expect(await applyBackendGeneration(root, plan.planId)).toEqual(plan);
  return plan;
}

function outputs(folder: string) {
  return Promise.all(
    ['manifest.json', 'orders.ts'].map((file) => readFile(join(folder, file), 'utf8')),
  );
}

it('plans without writing and produces identical bytes in fresh directories and on repeat', async () => {
  const { root, output } = await project();
  const before = await readdir(root, { recursive: true });
  const plan = await planBackendGeneration(root);
  expect(plan.directory).toBe(directory);
  expect(plan.changes).toContainEqual({ path: 'orders.ts', kind: 'create' });
  expect(await readdir(root, { recursive: true })).toEqual(before);
  expect(await generate(root)).toEqual(plan);
  const bytes = await outputs(output);
  expect(JSON.parse(bytes[0]!)).toEqual(plan.manifest);
  expect(plan.manifest.files).toHaveLength(1);
  const file = plan.manifest.files[0]!;
  expect(file.path).toBe('orders.ts');
  expect(file.hash).toBe(createHash('sha256').update(bytes[1]!).digest('hex'));
  expect(file.sources).toContain('orders/field/id');
  expect(file.sources).toContain('orders/operation/cancel');
  expect(plan.manifest.locations['orders/field/id']).toMatchObject({
    file: 'src/features/orders/orders.resource.ts',
    line: 3,
  });
  const repeat = await generate(root);
  expect(repeat.changes).toContainEqual({ path: 'orders.ts', kind: 'unchanged' });
  expect(await outputs(output)).toEqual(bytes);
  const other = await project();
  await generate(other.root);
  expect(await outputs(other.output)).toEqual(bytes);
});

it('invalidates stale plans, updates the changed contract and leaves handwritten actions intact', async () => {
  const { root, schema, action, output } = await project();
  await generate(root);
  const original = await outputs(output);
  const edited = handwritten.replace('pending', 'review');
  await writeFile(action, edited);
  const pending = await planBackendGeneration(root);
  expect(pending.changes).toContainEqual({ path: 'orders.ts', kind: 'unchanged' });
  await writeFile(schema, expanded);
  await expect(applyBackendGeneration(root, pending.planId)).rejects.toThrow(/stale/i);
  expect(await outputs(output)).toEqual(original);
  const changed = await generate(root);
  expect(changed.changes).toContainEqual({ path: 'orders.ts', kind: 'update' });
  expect(changed.manifest.files[0]!.sources).toContain('orders/field/note');
  expect(await readFile(join(output, 'orders.ts'), 'utf8')).toContain('"note": string | null;');
  expect(await readFile(action, 'utf8')).toBe(edited);
  expect(await readFile(schema, 'utf8')).toBe(expanded);
});

it('invalidates approval when only the managed route bindings change', async () => {
  const { root } = await project();
  const first = await generate(root);
  const pending = await planBackendGeneration(root);
  const alias = {
    access: 'managed',
    method: 'POST',
    path: '/api/orders/:id/void',
    operation: 'orders.cancel',
  };
  await writeFile(
    join(root, 'srijika.bindings.json'),
    JSON.stringify({ version: 1, routes: [alias] }),
  );
  await expect(applyBackendGeneration(root, pending.planId)).rejects.toThrow(/stale/i);
  const next = await generate(root);
  expect(next.manifest.revision).not.toBe(first.manifest.revision);
  expect(next.changes).toContainEqual({ path: 'manifest.json', kind: 'update' });
  expect(next.changes).toContainEqual({ path: 'orders.ts', kind: 'unchanged' });
});

it('emits a strict StoredRow that accepts nullable text and rejects numeric input', async () => {
  const { root, schema } = await project();
  await writeFile(schema, expanded);
  await generate(root);
  const consumer = join(root, 'consumer.ts');
  await writeFile(
    consumer,
    [
      "import type { StoredRow } from './" + directory + "/orders.js';",
      "const empty: StoredRow = { id: 'a', note: null };",
      "const text: StoredRow = { id: 'b', note: 'ready' };",
      "const invalid: StoredRow = { id: 'c', note: 42 };",
    ].join('\n'),
  );
  const program = ts.createProgram([consumer], {
    module: ts.ModuleKind.NodeNext,
    types: [],
    lib: ['lib.es2022.d.ts'],
    strict: true,
    noEmit: true,
  });
  const diagnostics = ts.getPreEmitDiagnostics(program);
  expect(
    diagnostics.map(({ code, file, start }) => ({
      code,
      path: file?.fileName,
      line: file && start !== undefined ? file.getLineAndCharacterOfPosition(start).line + 1 : null,
    })),
  ).toEqual([{ code: 2322, path: consumer.replaceAll('\\', '/'), line: 4 }]);
});

it('rejects an edited manifest before trusting its file hashes', async () => {
  const { root, output } = await project();
  const plan = await generate(root);
  const pending = await planBackendGeneration(root);
  const changed = structuredClone(plan.manifest);
  changed.files[0]!.hash = '0'.repeat(64);
  await writeFile(join(output, 'manifest.json'), JSON.stringify(changed, null, 2) + '\n');
  const before = await outputs(output);
  await expect(planBackendGeneration(root)).rejects.toThrow(/manifest|checksum/i);
  await expect(applyBackendGeneration(root, pending.planId)).rejects.toThrow(/manifest|checksum/i);
  expect(await outputs(output)).toEqual(before);
});

it('removes only stale products whose bytes still match the previous manifest', async () => {
  const { root, output, schema } = await project();
  const users = join(root, 'src/features/users');
  const declaration = join(users, 'users.resource.ts');
  await mkdir(users);
  await writeFile(
    declaration,
    "export default { id: 'users', fields: { id: { type: 'uuid', primary: true } }, operations: {} };",
  );
  await generate(root);
  const stale = join(output, 'users.ts');
  const original = await readFile(stale);
  await unlink(declaration);
  const clean = await planBackendGeneration(root);
  expect(clean.changes).toContainEqual({ path: 'users.ts', kind: 'remove' });
  await writeFile(stale, 'manual edit');
  await expect(applyBackendGeneration(root, clean.planId)).rejects.toThrow(/stale|conflict/i);
  const conflict = await planBackendGeneration(root);
  expect(conflict.changes).toContainEqual(
    expect.objectContaining({ path: 'users.ts', kind: 'conflict' }),
  );
  await expect(applyBackendGeneration(root, conflict.planId)).rejects.toThrow(/conflict/i);
  expect(await readFile(stale, 'utf8')).toBe('manual edit');
  await writeFile(stale, original);
  await generate(root);
  expect((await readdir(output)).sort()).toEqual(['manifest.json', 'orders.ts']);
  expect(await readFile(schema, 'utf8')).toBe(orders);
});

it.each(['orders.ts', 'extra.ts'])(
  'preserves local edits to %s and blocks the entire update',
  async (file) => {
    const { root, output, schema } = await project();
    await generate(root);
    await writeFile(schema, expanded);
    const pending = await planBackendGeneration(root);
    const local = join(output, file);
    await writeFile(local, 'manual edit');
    const before = await outputs(output);
    await expect(applyBackendGeneration(root, pending.planId)).rejects.toThrow(/stale|conflict/i);
    const blocked = await planBackendGeneration(root);
    expect(blocked.changes).toContainEqual(
      expect.objectContaining({ path: file, kind: 'conflict' }),
    );
    await expect(applyBackendGeneration(root, blocked.planId)).rejects.toThrow(/conflict/i);
    expect(await readFile(local, 'utf8')).toBe('manual edit');
    expect(await outputs(output)).toEqual(before);
  },
);

const report: BackendGenerator = {
  id: 'report',
  version: 1,
  capabilities: ['policies', 'transactions', 'actions', 'record-locks'],
  render(ir, bindings) {
    return ir.resources.map(({ id }) => ({
      path: id + '.json',
      sources: [id],
      content:
        JSON.stringify({ target: bindings.target, id, actions: ir.requirements.actions }) + '\n',
    }));
  },
};

it('supports a separate generator using the same IR and target bindings', async () => {
  const { root, output } = await project();
  await generate(root);
  const baseline = await outputs(output);
  const plan = await planBackendGeneration(root, report, 'typescript');
  expect(plan.directory).toBe('.srijika/generated/backend/report');
  const updated = {
    ...report,
    render: () => [{ path: 'orders.json', content: '{}', sources: ['orders'] }],
  };
  await expect(applyBackendGeneration(root, plan.planId, updated)).rejects.toThrow(/stale/i);
  await applyBackendGeneration(root, plan.planId, report, 'typescript');
  expect(JSON.parse(await readFile(join(root, plan.directory, 'orders.json'), 'utf8'))).toEqual({
    target: 'typescript',
    id: 'orders',
    actions: ['orders.cancel'],
  });
  expect(await outputs(output)).toEqual(baseline);
});

it('requires every IR capability before invoking the generator', async () => {
  const { root } = await project();
  const render = vi.fn(() => []);
  await expect(
    planBackendGeneration(root, {
      ...report,
      capabilities: ['policies', 'transactions', 'actions'],
      render,
    }),
  ).rejects.toThrow(/record-locks/);
  for (const unknown of [{ version: 2 }, { capabilities: ['unsupported'] }]) {
    const invalid = { ...report, ...unknown, render } as unknown as BackendGenerator;
    await expect(planBackendGeneration(root, invalid)).rejects.toThrow(/version|capabilities/i);
  }
  expect(render).not.toHaveBeenCalled();
});

it('rejects invalid output paths, duplicate products and unknown source references', async () => {
  const { root, action } = await project();
  const file = { path: 'orders.ts', content: 'export {};\n', sources: ['orders'] };
  for (const path of [
    '../outside.ts',
    '/absolute.ts',
    'nested\\outside.ts',
    'manifest.json',
    'NUL.txt',
  ]) {
    await expect(
      planBackendGeneration(root, { ...report, render: () => [{ ...file, path }] }),
    ).rejects.toThrow(/path/i);
  }
  await expect(planBackendGeneration(root, { ...report, id: '../outside' })).rejects.toThrow(
    /generator/i,
  );
  for (const path of ['orders.ts', 'Orders.ts', 'orders.ts/index.ts']) {
    await expect(
      planBackendGeneration(root, { ...report, render: () => [file, { ...file, path }] }),
    ).rejects.toThrow(/conflict|duplicate/i);
  }
  await expect(
    planBackendGeneration(root, {
      ...report,
      render: () => [{ ...file, sources: ['orders/field/missing'] }],
    }),
  ).rejects.toThrow(/source reference/i);
  expect(await readFile(action, 'utf8')).toBe(handwritten);
});

it.skipIf(process.platform === 'win32')(
  'rejects linked ancestors and files even after a clean plan',
  async () => {
    const { root, action, output } = await project();
    const outside = await temporaryRoot();
    const parent = join(root, '.srijika');
    const plan = await planBackendGeneration(root);
    await symlink(outside, parent, 'dir');
    await expect(planBackendGeneration(root)).rejects.toThrow(/link/i);
    await expect(applyBackendGeneration(root, plan.planId)).rejects.toThrow(/link/i);
    expect(await readdir(outside)).toEqual([]);
    await unlink(parent);
    await generate(root);
    const repeat = await planBackendGeneration(root);
    const product = join(output, 'orders.ts');
    await unlink(product);
    await symlink(action, product, 'file');
    await expect(planBackendGeneration(root)).rejects.toThrow(/link/i);
    await expect(applyBackendGeneration(root, repeat.planId)).rejects.toThrow(/link/i);
    await unlink(product);
    await link(action, product);
    await expect(planBackendGeneration(root)).rejects.toThrow(/link/i);
    expect(await readFile(action, 'utf8')).toBe(handwritten);
  },
);
