import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import {
  appendFile,
  cp,
  link,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { planBackendEdit } from '../../packages/developer-engine/src';
import { createSrijikaMcpServer } from '../../packages/mcp-server/src';

const fixture = new URL('../../examples/native-gateways/', import.meta.url);
const file = 'src/features/orders/orders.resource.ts';
const change = { resource: 'orders', operation: 'read', policy: 'operator', enabled: true };
const placeholder = 'private-comment-value';

async function project() {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'backend-edit-')));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  const root = join(directory, 'service');
  await mkdir(root);
  await Promise.all(
    ['go.mod', 'Cargo.toml', 'src', 'srijika.bindings.json'].map((part) =>
      cp(new URL(part, fixture), join(root, part), { recursive: true }),
    ),
  );
  const server = createSrijikaMcpServer({ projectRoot: root });
  const client = new Client({ name: 'review', version: '1' });
  const [caller, host] = InMemoryTransport.createLinkedPair();
  await server.connect(host);
  await client.connect(caller);
  onTestFinished(async () => {
    await client.close();
    await server.close();
  });
  async function call(tool: 'inspect' | 'plan' | 'apply', args: Record<string, unknown>) {
    const result = CallToolResultSchema.parse(
      await client.callTool({
        name: 'srijika_backend_' + tool,
        arguments: args,
      }),
    );
    expect(JSON.stringify(result)).not.toContain(placeholder);
    expect(JSON.stringify(result)).not.toContain(root);
    return result;
  }
  return { root, call, directory };
}

it.each([
  ['typescript', 'ts'],
  ['go', 'go'],
  ['rust', 'rs'],
] as const)(
  'binds reviewed %s changes to the selected API, revision, target and request',
  async (target, ext) => {
    const { root, call } = await project();
    const declaration = join(root, file);
    const action = join(root, 'src/features/orders/operations/quote/quote.' + ext);
    const [original, code] = await Promise.all([
      readFile(declaration, 'utf8'),
      readFile(action, 'utf8'),
    ]);
    const graph = await call('inspect', { target, node: 'orders/operation/quote' });
    const revision = (graph.structuredContent?.['result'] as { revision: string }).revision;
    const planned = await call('plan', { target, revision, change });
    const plan = await planBackendEdit(root, change, { target, apiRoot: root, standalone: true });
    expect(planned.structuredContent?.['result']).toEqual(plan);
    expect(plan).toMatchObject({ file, target, revision, before: '', line: 4, column: 16 });
    expect(original.slice(plan.start, plan.end)).toEqual(plan.before);
    expect(Buffer.byteLength(JSON.stringify(planned.structuredContent?.['result']))).toBeLessThan(
      1024,
    );
    const args = { target, change, planId: plan.planId };
    expect(
      (await call('apply', { ...args, target: target === 'go' ? 'rust' : 'go' })).isError,
    ).toBe(true);
    expect(
      (await call('apply', { ...args, change: { ...change, operation: 'list' } })).isError,
    ).toBe(true);
    await appendFile(action, '\n// ' + placeholder + '\n');
    expect((await call('plan', { target, revision, change })).isError).toBe(true);
    expect((await call('apply', args)).isError).toBe(true);
    expect(await readFile(declaration, 'utf8')).toBe(original);
    const fresh = await call('plan', { target, change });
    const next = fresh.structuredContent?.['result'] as typeof plan;
    expect(next.revision).not.toBe(plan.revision);
    const applied = await call('apply', {
      target,
      change,
      revision: next.revision,
      planId: next.planId,
    });
    expect(applied.structuredContent?.['result']).toMatchObject({ file, target, changed: true });
    expect(await readFile(declaration, 'utf8')).toBe(
      original.slice(0, next.start) + next.after + original.slice(next.end),
    );
    expect(await readFile(action, 'utf8')).toBe(code + '\n// ' + placeholder + '\n');
  },
  15000,
);

it('refuses unknown writes, paths, mixed edit kinds and calls without a reviewed plan', async () => {
  const { root, call } = await project();
  const original = await readFile(join(root, file), 'utf8');
  const target = 'go';
  const args = { change, target };
  for (const request of [
    { change },
    { ...args, file: '../other' },
    { ...args, planId: '0'.repeat(64) },
    { ...args, target: 'python' },
    { ...args, change: { ...change, enabled: false } },
    { ...args, change: { ...change, resource: '../orders' } },
    { ...args, change: { ...change, field: 'id' } },
    { ...args, change: { ...change, source: 'replace' } },
    { ...args, change: { ...change, operation: 'x/y' } },
    { ...args, change: { ...change, policy: 'missing' } },
    { ...args, change: { resource: 'orders', operation: 'quote', enabled: false } },
  ])
    expect((await call('plan', request)).isError).toBe(true);
  const plan = await planBackendEdit(root, change, { target, apiRoot: root });
  expect((await call('apply', args)).isError).toBe(true);
  expect((await call('apply', { ...args, planId: plan.planId, patch: 'ignore' })).isError).toBe(
    true,
  );
  expect(await readFile(join(root, file), 'utf8')).toBe(original);
});

it('refuses cross-project plans, nested roots and architecture-only writes', async () => {
  const [a, b] = await Promise.all([project(), project()]);
  const args = { target: 'rust', change };
  const preview = await a.call('plan', args);
  const plan = preview.structuredContent?.['result'] as { planId: string };
  const apply = { ...args, planId: plan.planId };
  expect((await b.call('apply', apply)).isError).toBe(true);
  await writeFile(join(a.directory, 'srijika.workspace.json'), '{}');
  expect((await a.call('apply', apply)).isError).toBe(true);
  await writeFile(
    join(b.root, 'srijika.backend.json'),
    JSON.stringify({
      version: 1,
      target: 'rust',
      mode: 'architecture-only',
      database: 'none',
      adapter: 'none',
      auth: 'none',
      apps: [],
    }),
  );
  expect(JSON.stringify(await b.call('plan', args))).toContain('read-only');
  expect(JSON.stringify(await b.call('apply', apply))).toContain('read-only');
});

it('never sends private comments, compiler snippets or credentials in a declaration diff', async () => {
  const { root, call } = await project();
  const target = 'go';
  const path = join(root, file);
  const original = await readFile(path, 'utf8');
  const commented = original.replace(
    'operations: {',
    'operations: { read: { policy: /* ' + placeholder + " */ 'operator' },",
  );
  await writeFile(path, commented);
  const decline = await call('plan', {
    target,
    change: { resource: 'orders', operation: 'read', enabled: false },
  });
  expect(decline.isError).toBe(true);
  expect(JSON.stringify(decline)).toContain('comments');
  const keep = await call('plan', { target, change });
  expect(keep.structuredContent?.['result']).toMatchObject({
    before: "'operator'",
    after: "'operator'",
  });
  expect(await readFile(path, 'utf8')).toBe(commented);
  await writeFile(
    path,
    original.replace('operations: {', "operations: { '" + placeholder + "': {},"),
  );
  expect((await call('plan', { target, change })).isError).toBe(true);
});

it('changes only the literal in an owner field group and preserves comments, line endings and BOM', async () => {
  const { root, call } = await project();
  const target = 'rust';
  const path = join(root, file);
  const group = 'src/features/orders/fields/price.fields.ts';
  const declaration =
    "import price from './fields/price.fields.js';\n" +
    (await readFile(path, 'utf8')).replace("shipping_cents: { type: 'integer' }", '...price');
  const source =
    "\uFEFFexport default {\r\n  shipping_cents: { type: 'integer', filter: (/* " +
    placeholder +
    ' */ false) },\r\n} as const;\r\n';
  await mkdir(join(root, 'src/features/orders/fields'), { recursive: true });
  await Promise.all([writeFile(path, declaration), writeFile(join(root, group), source)]);
  const args = {
    target,
    change: { resource: 'orders', field: 'shipping_cents', flag: 'filter', enabled: true },
  };
  const preview = await call('plan', args);
  expect(preview.structuredContent?.['result']).toMatchObject({
    file: group,
    before: 'false',
    after: 'true',
    line: 2,
  });
  const { planId } = preview.structuredContent?.['result'] as { planId: string };
  expect((await call('apply', { ...args, planId })).isError).not.toBe(true);
  expect(await readFile(path, 'utf8')).toBe(declaration);
  expect(await readFile(join(root, group), 'utf8')).toBe(source.replace('false', 'true'));
});

it('rejects a declaration hard-linked to an unowned file', async () => {
  const { root, call, directory } = await project();
  const plan = await planBackendEdit(root, change, { apiRoot: root, target: 'go' });
  await link(join(root, file), join(directory, 'outside.ts'));
  expect((await call('apply', { target: 'go', change, planId: plan.planId })).isError).toBe(true);
  expect((await call('plan', { target: 'go', change })).isError).toBe(true);
});

it('omits sensitive test references and keeps declared consumers connected', async () => {
  const { root, call } = await project();
  const target = 'rust';
  const path = join(root, file);
  const source = (await readFile(path, 'utf8')).replace(
    'operations: {',
    "operations: { read: { policy:'operator' },",
  );
  const nodes = ['orders', 'credentials'].map((name) => ({
    id: 'test/' + name,
    kind: 'test',
    file: 'check.ts',
    line: 1,
    label: name,
  }));
  const edges = nodes.map(({ id }) => ({
    from: id,
    to: 'orders/operation/read',
    file: 'check.ts',
    line: 1,
    reason: 'Checks the selected operation',
  }));
  await Promise.all([
    writeFile(path, source),
    writeFile(join(root, 'check.ts'), 'export const check = true;\n'),
    writeFile(join(root, 'srijika.connections.json'), JSON.stringify({ version: 1, nodes, edges })),
  ]);
  const selected = await call('plan', { target, change });
  expect(selected.structuredContent?.['result']).toMatchObject({ affectedTests: ['test/orders'] });
  const refused = await call('plan', {
    target,
    change: { resource: 'orders', operation: 'read', enabled: false },
  });
  expect(refused.isError).toBe(true);
  expect(await readFile(path, 'utf8')).toBe(source);
});
