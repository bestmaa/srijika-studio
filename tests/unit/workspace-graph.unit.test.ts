import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runSrijikaCli } from '../../packages/cli/src/cli';
import { createSrijikaMcpServer } from '../../packages/mcp-server/src';
import {
  createServiceWorkspace,
  exportBackend,
  initializeBackend,
  loadWorkspaceGraph,
  traceWorkspaceGraph,
  workspaceGraphPage,
} from '../../packages/developer-engine/src';

let root: string;
const apps = [
  { id: 'north', root: 'north/api', kind: 'api', mount: '/north', databaseRef: 'inventory' },
  { id: 'south', root: 'south/api', kind: 'api', mount: '/south', databaseRef: 'inventory' },
  { id: 'shared', root: 'lib/shared', kind: 'package' },
  { id: 'shop', root: 'apps/shop', kind: 'react' },
];
it('keeps one-letter app IDs distinct from drive prefixes', async () => {
  await registry(apps.map((app) => (app.id === 'shop' ? { ...app, id: 'a' } : app)));
  const graph = await loadWorkspaceGraph(root);
  expect(traceWorkspaceGraph(graph, north)).toContain('a::file/src/List.test.ts');
});

it('filters private package evidence and changes revisions when an app narrows access', async () => {
  const original = await loadWorkspaceGraph(root);
  await save(
    'apps/shop/srijika.disclosure.json',
    JSON.stringify({ version: 1, excludePaths: ['src/List.ts'] }),
  );
  const update = await loadWorkspaceGraph(root);
  expect(update.revision).not.toEqual(original.revision);
  expect(update.withheld).toBeGreaterThan(0);
  expect(update.requiresFullVerification).toBe(true);
  expect(JSON.stringify(update)).not.toContain('src/List.ts');
  await save(
    'srijika.disclosure.json',
    JSON.stringify({ version: 1, excludePaths: ['apps/shop'] }),
  );
  const filtered = await loadWorkspaceGraph(root);
  expect(JSON.stringify(filtered)).not.toContain('apps/shop');
  expect(filtered.edges.every((e) => e.revision === filtered.revision)).toBe(true);
});

const north = 'north::orders/field/note',
  south = 'south::orders/field/note';
const save = async (file: string, text: string) => {
  const path = join(root, file);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
};
const registry = (entries: unknown[] = apps) =>
  save('srijika.workspace.json', JSON.stringify({ version: 3, apps: entries }, null, 2));
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'workspace-graph-')));
  for (const region of ['north', 'south']) {
    const path = region + '/api';
    await mkdir(join(root, path), { recursive: true });
    await initializeBackend(join(root, path), 'sqlite');
    await save(
      path + '/src/features/orders/orders.resource.ts',
      `export default {
      id:'orders',fields:{id:{type:'uuid',primary:true},note:{type:'text',writable:true},
      internal_code:{type:'text',private:true},${region}_ref:{type:'text'}},
      operations:{list:{policy:'own'}}
    };`,
    );
  }
  await save(
    'lib/shared/package.json',
    JSON.stringify({ name: '@shop/shared', exports: { '.': './index.js' } }),
  );
  await save('lib/shared/index.ts', "export {load} from './load.js';");
  await save(
    'lib/shared/load.ts',
    "export const load=()=>fetch('/north/api/orders?key=redacted');",
  );
  await save('apps/shop/srijika.config.json', '{"sourceOfTruth":"tsx","entry":"src/Menu.ui.tsx"}');
  await save('apps/shop/src/List.ts', "import {load} from '@shop/shared'; export const list=load;");
  await save('apps/shop/src/List.test.ts', "import './List.js';");
  await save('apps/shop/src/Other.test.ts', "fetch('/south/api/orders');");
  await registry();
});
afterEach(() => rm(root, { recursive: true, force: true }));

it('traces public fields, mounted routes, explicit entries and tests without merging local identities', async () => {
  const graph = await loadWorkspaceGraph(root);
  expect(
    graph.requiresFullVerification,
    JSON.stringify(graph.nodes.filter((n) => n.kind === 'uncertain')),
  ).toBe(false);
  expect(traceWorkspaceGraph(graph, north)).toContain('shop::file/src/List.test.ts');
  expect(traceWorkspaceGraph(graph, north)).not.toContain('shop::file/src/Other.test.ts');
  expect(traceWorkspaceGraph(graph, south)).toContain('shop::file/src/Other.test.ts');
  expect(traceWorkspaceGraph(graph, south)).not.toContain('shop::file/src/List.test.ts');
  expect(JSON.stringify(graph)).not.toMatch(/internal_code|redacted/);
  expect(
    graph.edges.find(
      (edge) => edge.from === 'shared::request/load.ts#1' && edge.kind === 'endpoint',
    ),
  ).toMatchObject({
    to: 'north::orders/contract/list',
    certainty: 'inferred',
    revision: graph.revision,
    location: { file: 'lib/shared/load.ts', line: 1, column: 23 },
  });
  expect(graph.edges).toContainEqual(
    expect.objectContaining({
      from: 'shop::file/src/List.ts',
      to: 'shared::mixed/export/.',
      kind: 'package',
    }),
  );
  const cycle = traceWorkspaceGraph(graph, 'north::mixed/database');
  expect(cycle).toContain('south::mixed/database');
  expect(cycle).toHaveLength(new Set(cycle).size);
  expect(() => traceWorkspaceGraph(graph, 'orders/field/note')).toThrow(/Unknown/);
});

it('recomputes a changed public contract and qualified callers without modifying the other API', async () => {
  const before = await loadWorkspaceGraph(root);
  const file = 'north/api/src/features/orders/orders.resource.ts';
  const original = await readFile(join(root, file), 'utf8');
  await save(file, original.replace("note:{type:'text'", "note:{type:'integer'"));
  const changed = await loadWorkspaceGraph(root);
  expect(changed.revision).not.toBe(before.revision);
  expect(traceWorkspaceGraph(changed, north)).toEqual(traceWorkspaceGraph(before, north));
  expect(traceWorkspaceGraph(changed, north)).toContain('shop::file/src/List.test.ts');
  expect(traceWorkspaceGraph(changed, north)).toContain('south::mixed/database');
  expect(traceWorkspaceGraph(changed, south)).toEqual(traceWorkspaceGraph(before, south));
  expect(changed).toEqual(await loadWorkspaceGraph(root, { cache: 'off' }));
});

it('shows cross-package cycles and flags roots outside script coverage', async () => {
  await save(
    'lib/helper/package.json',
    JSON.stringify({ name: '@shop/helper', exports: './index.ts' }),
  );
  await save('lib/helper/index.ts', "export {load} from '@shop/shared';");
  await save('lib/shared/index.ts', "import '@shop/helper';export {load} from './load.js';");
  await save('lib/native/go.mod', 'module example.test/native');
  await registry([
    ...apps,
    { id: 'helper', root: 'lib/helper', kind: 'package' },
    { id: 'native', root: 'lib/native', kind: 'package' },
  ]);
  const graph = await loadWorkspaceGraph(root);
  const ids = traceWorkspaceGraph(graph, 'shared::file/load.ts');
  expect(ids).toContain('helper::file/index.ts');
  expect(ids).toHaveLength(new Set(ids).size);
  expect(graph.requiresFullVerification).toBe(true);
  expect(graph.edges).toContainEqual(
    expect.objectContaining({ from: 'native::mixed/root', certainty: 'unknown' }),
  );
});

it('links a saved public client to its provider and marks a modified copy unknown', async () => {
  const api = join(root, 'north/api');
  const { directory } = await exportBackend(api);
  const client = await readFile(join(api, directory, 'client.ts'), 'utf8');
  await save('lib/shared/client.ts', client);
  await save(
    'lib/shared/load.ts',
    "import {createClient} from './client';const client=createClient({baseUrl:origin}); export const load=()=>client.orders.list();",
  );
  const exact = await loadWorkspaceGraph(root);
  expect(exact.requiresFullVerification).toBe(false);
  expect(exact.edges).toContainEqual(
    expect.objectContaining({
      from: 'shared::file/client.ts',
      to: 'north::orders/client/list',
      kind: 'client',
    }),
  );
  expect(traceWorkspaceGraph(exact, north)).toContain('shop::file/src/List.test.ts');
  expect(traceWorkspaceGraph(exact, south)).not.toContain('shop::file/src/List.test.ts');
  const declaration = 'src/features/orders/orders.resource.ts';
  await save('south/api/' + declaration, await readFile(join(api, declaration), 'utf8'));
  const shared = await loadWorkspaceGraph(root);
  expect(shared.requiresFullVerification).toBe(true);
  expect(
    shared.edges.filter((edge) => edge.kind === 'client' && edge.certainty === 'unknown'),
  ).toHaveLength(2);
  await save('lib/shared/client.ts', client + '\n');
  expect((await loadWorkspaceGraph(root)).requiresFullVerification).toBe(true);
});

it('keeps uncertainty for inaccessible exports, ambiguous providers and dynamic requests', async () => {
  await save(
    'apps/shop/src/Lookup.ts',
    "import '@shop/shared/private'; import(which); fetch(path);",
  );
  await save('lib/shared/private.ts', 'export const value = 1;');
  await registry(apps.map((app) => (app.id === 'south' ? { ...app, mount: '/north' } : app)));
  const graph = await loadWorkspaceGraph(root);
  expect(graph.requiresFullVerification).toBe(true);
  expect(graph.nodes.filter((n) => n.kind === 'uncertain').map((n) => n.label)).toEqual(
    expect.arrayContaining([
      'Missing, private or ambiguous package entry',
      'Dynamic import',
      'Unresolved request',
    ]),
  );
  expect(
    graph.edges.some((e) => e.from.startsWith('shop::') && e.to === 'shared::file/private.ts'),
  ).toBe(false);
  expect(workspaceGraphPage(graph, { node: north }).requiresFullVerification).toBe(true);
  await symlink(join(root, 'north/api'), join(root, 'lib/shared/linked'));
  await expect(loadWorkspaceGraph(root)).rejects.toThrow(/symbolic link/);
});

it('measures a package refresh against a clean rebuild and rejects stale pages', async () => {
  for (let i = 0; i < 40; i++)
    await save('lib/shared/value' + i + '.ts', 'export const value=' + i + ';');
  const start = performance.now();
  const cold = await loadWorkspaceGraph(root);
  const indexed = performance.now();
  const previous = traceWorkspaceGraph(cold, north);
  await save('lib/shared/load.ts', "export const load=()=>fetch('/south/api/orders');");
  let reused = 0;
  const edited = performance.now();
  const refresh = await loadWorkspaceGraph(root, {
    onStats: (s) => {
      reused += s.reused;
    },
  });
  const refreshed = performance.now();
  const clean = await loadWorkspaceGraph(root, { cache: 'off' });
  const rebuilt = performance.now();
  expect(reused).toBeGreaterThanOrEqual(40);
  expect(refresh).toEqual(clean);
  expect(refresh.revision).not.toBe(cold.revision);
  expect(() => workspaceGraphPage(refresh, { offset: 1, revision: cold.revision })).toThrow(
    /current revision/,
  );
  expect(() => workspaceGraphPage(refresh, { offset: 1 })).toThrow(/current revision/);
  const current = traceWorkspaceGraph(refresh, north);
  expect(previous).toContain('shop::file/src/List.test.ts');
  expect(current).not.toContain('shop::file/src/List.test.ts');
  expect(traceWorkspaceGraph(refresh, south)).toContain('shop::file/src/List.test.ts');
  expect(current).toEqual(traceWorkspaceGraph(clean, north));
  if (process.env['SRIJIKA_GRAPH_BENCHMARK'])
    console.info({
      coldMs: Math.round(indexed - start),
      refreshMs: Math.round(refreshed - edited),
      cleanMs: Math.round(rebuilt - refreshed),
      reused,
      before: previous.length,
      after: current.length,
      clean: traceWorkspaceGraph(clean, north).length,
      nodes: refresh.nodes.length,
      edges: refresh.edges.length,
    });
});

it('agrees over CLI and the read-only connection with revision-bound pages', async () => {
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  let page: ReturnType<typeof workspaceGraphPage>;
  try {
    expect(
      await runSrijikaCli(['workspace', 'graph', root, '--node', north, '--limit', '4', '--json']),
    ).toBe(0);
    page = JSON.parse(String(output.mock.lastCall?.[0])) as typeof page;
  } finally {
    output.mockRestore();
  }
  const server = createSrijikaMcpServer({ projectRoot: root, profile: 'context' });
  const client = new Client({ name: 'graph-tests', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  const name = 'srijika_workspace_graph';
  try {
    const tool = (await client.listTools()).tools.find((t) => t.name === name);
    expect(tool?.annotations?.readOnlyHint).toBe(true);
    const first = await client.callTool({ name, arguments: { node: north, limit: 4 } });
    expect(first.structuredContent).toEqual(page);
    expect(page.nextOffset).toBe(4);
    const args = { node: north, offset: 4, revision: page.revision };
    const next = await client.callTool({ name, arguments: args });
    expect(next.structuredContent).toEqual(
      workspaceGraphPage(await loadWorkspaceGraph(root), args),
    );
    await save('lib/shared/index.ts', 'export {};');
    expect((await client.callTool({ name, arguments: args })).isError).toBe(true);
  } finally {
    await client.close();
    await server.close();
  }
});

it('returns the same compact workspace budget diagnostic and retry page through both clients', async () => {
  const file = 'src/' + 'item'.repeat(48) + 'orders.ts';
  await save('apps/shop/' + file, 'export const id = 1;');
  const node = 'shop::file/' + file;
  const server = createSrijikaMcpServer({ projectRoot: root, profile: 'context' });
  const client = new Client({ name: 'graph-tests', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  const call = (options: Record<string, unknown>) =>
    client.callTool({ name: 'srijika_workspace_graph', arguments: { node, ...options } });
  const run = (tokens: number) =>
    runSrijikaCli([
      'workspace',
      'graph',
      root,
      '--node',
      node,
      '--compact',
      '--tokens',
      String(tokens),
    ]);
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    const result = await call({ compact: true, tokens: 256 });
    expect(result.isError).toBe(true);
    const message = (result.content as { text: string }[])[0]!.text;
    const min = /Minimum (\d+) estimated tokens, (\d+) UTF-8 bytes/.exec(message);
    expect(min, message).toBeTruthy();
    await expect(run(256)).rejects.toThrow(message);
    const tokens = Number(min![1]);
    await run(tokens);
    const json = String(output.mock.lastCall?.[0]);
    expect(Buffer.byteLength(json) + 1).toBe(Number(min![2]));
    const retry = await call({ compact: true, tokens });
    expect(retry.structuredContent).toEqual(JSON.parse(json));
    for (const invalid of [
      { tokens },
      { compact: true, tokens: 255 },
      { compact: true, traceStorage: 'forward' },
    ])
      expect((await call(invalid)).isError).toBe(true);
  } finally {
    output.mockRestore();
    await client.close();
    await server.close();
  }
});

it('keeps a nested service under one qualified root', async () => {
  await createServiceWorkspace(join(root, 'managed'), 'sqlite', ['seller']);
  await registry([...apps, { kind: 'service', root: 'managed', id: 'billing', mount: '/billing' }]);
  const graph = await loadWorkspaceGraph(root);
  expect(graph.nodes.find((node) => node.id === 'billing::orders/field/note')).toMatchObject({
    app: 'billing',
    location: { file: 'managed/apps/api/src/features/orders/orders.resource.ts' },
  });
  expect(graph.apps).toHaveLength(5);
}, 30000);

it('does not advertise the graph on older or unmarked roots', async () => {
  for (const version of [1, 2, undefined]) {
    if (version) await save('srijika.workspace.json', JSON.stringify({ version }));
    else await rm(join(root, 'srijika.workspace.json'));
    const server = createSrijikaMcpServer({ projectRoot: root, profile: 'context' });
    const client = new Client({ name: 'older-roots', version: '1' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    await client.connect(b);
    try {
      expect((await client.listTools()).tools.map((t) => t.name)).not.toContain(
        'srijika_workspace_graph',
      );
      await expect(loadWorkspaceGraph(root)).rejects.toThrow(/version 3/);
    } finally {
      await client.close();
      await server.close();
    }
  }
});
