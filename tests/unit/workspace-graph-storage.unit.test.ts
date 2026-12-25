import { cp, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { expect, it, onTestFinished, vi } from 'vitest';
import { runSrijikaCli } from '../../packages/cli/src/cli';
import {
  loadWorkspaceGraph,
  parseMixedWorkspace,
  workspaceGraphPage,
  traceWorkspaceGraph,
  type WorkspaceGraph,
} from '../../packages/developer-engine/src';
import { createSrijikaMcpServer } from '../../packages/mcp-server/src';
import { writeBuildFile } from '../fixtures/mixed-build';

const mappings = [
  { operation: 'orders.cancel', provider: 'mysql', databaseRef: 'archive' },
  { operation: 'orders.cancel', provider: 'ledger-store', databaseRef: 'ledger' },
];
const apps = [
  {
    kind: 'api',
    id: 'north',
    root: 'north',
    mount: '/north',
    databaseRef: 'primary',
    dependsOn: [],
  },
  {
    kind: 'api',
    id: 'south',
    root: 'south',
    mount: '/south',
    databaseRef: 'primary',
    storageMappings: mappings,
    dependsOn: [],
  },
  { kind: 'react', id: 'shop', root: 'web', dependsOn: ['north', 'south'] },
];
const request = (index: number) => 'shop::request/src/Orders.tsx#' + index;
const forward = (graph: WorkspaceGraph, index: number) =>
  workspaceGraphPage(graph, { node: request(index), traceStorage: 'forward' });
const reverse = (graph: WorkspaceGraph, node: string) =>
  workspaceGraphPage(graph, { node, traceStorage: 'reverse' });
const ids = (page: ReturnType<typeof forward>) =>
  page.items.flatMap((item) => ('id' in item ? [item.id] : []));

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'workspace-storage-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const save = (file: string, source: string) => writeBuildFile(root, file, source);
  const registry = (entries: unknown[]) =>
    save('srijika.workspace.json', JSON.stringify({ version: 3, apps: entries }, null, 2));
  for (const [app, language] of [
    ['north', 'rust'],
    ['south', 'python'],
  ] as const) {
    await cp('examples/' + language + '-orders', join(root, app), { recursive: true });
    await save(
      app + '/srijika.database.json',
      JSON.stringify(
        {
          version: 1,
          driver: 'postgres',
          url: 'postgres://user:private-value@db.invalid/catalog',
        },
        null,
        2,
      ),
    );
  }
  await save('web/srijika.config.json', '{"sourceOfTruth":"tsx","entry":"src/Home.ui.tsx"}');
  await save(
    'web/src/Orders.tsx',
    [
      "fetch('/north/api/orders/123/cancel?key=private-value', { method: 'POST' });",
      "fetch('/south/api/orders/123/cancel', { method: 'POST' });",
      "fetch('/south/api/orders');",
      'fetch(path);',
      "fetch(active ? '/north/api/orders' : '/south/api/orders');",
    ].join('\n'),
  );
  await registry(apps);
  return { root, save, registry };
}

it('follows one mounted contract through a source binding and declared storage in either direction', async () => {
  const { root } = await fixture();
  const graph = await loadWorkspaceGraph(root);
  const north = forward(graph, 1);
  expect(north.unresolved).toBe(false);
  expect(ids(north)).toEqual([
    request(1),
    'north::orders/contract/cancel',
    'north::orders/handler/cancel',
    'north::mixed/storage/postgres',
    'north::mixed/database',
  ]);
  const south = forward(graph, 2);
  expect(south.items).toContainEqual(
    expect.objectContaining({
      id: 'south::orders/contract/cancel',
      label: 'POST /api/orders/:id/cancel',
    }),
  );
  for (const [page, language, file] of [
    [north, 'Rust', 'north/src/features/orders/operations/cancel/mod.rs'],
    [south, 'Python', 'south/src/features/orders/operations/cancel/cancel.py'],
  ] as const) {
    const target = page.items.find((item) => item.kind === 'handler')!;
    expect(target).toMatchObject({ label: language + ' cancel', location: { file } });
    const { start, end } = target.location;
    expect((await readFile(join(root, file), 'utf8')).slice(start, end)).toBe('cancel');
    const links = page.items.filter((item) => 'from' in item);
    expect(links[0]).toMatchObject({
      kind: 'endpoint',
      location: { file: 'web/src/Orders.tsx' },
      certainty: 'inferred',
    });
    expect(links[1]).toMatchObject({
      kind: 'storage',
      location: { file: file.split('/')[0] + '/srijika.bindings.json' },
      certainty: 'observed',
    });
    expect(links.find((link) => link.to.endsWith('mixed/storage/postgres'))).toMatchObject({
      kind: 'storage',
      location: { file: file.split('/')[0] + '/srijika.database.json', line: 3 },
      certainty: 'inferred',
    });
    expect(
      links.every(
        (edge) =>
          edge.revision === graph.revision && edge.location.line > 0 && edge.location.column > 0,
      ),
    ).toBe(true);
  }
  const mysql = 'south::mixed/storage/external/mysql/archive';
  expect(ids(south)).toContain(mysql);
  expect(ids(south)).toContain('south::mixed/storage/external/ledger-store/ledger');
  expect(ids(reverse(graph, mysql))).toEqual([
    mysql,
    'south::orders/handler/cancel',
    'south::orders/contract/cancel',
    request(2),
  ]);
  expect(
    ids(reverse(graph, 'north::mixed/database')).filter((id) => id.startsWith('shop::')),
  ).toEqual([request(1)]);
  expect(traceWorkspaceGraph(graph, 'north::orders/field/note')).not.toContain(request(2));
  const managed = forward(graph, 3);
  expect(ids(managed)).toContain('south::orders/handler/list');
  expect(ids(managed)).not.toContain(mysql);
  expect(JSON.stringify(graph)).not.toMatch(/private-value|internal_note|postgres:\/\//);
});

it('traces only unique local requests in a nested service with its own frontend', async () => {
  const { root, save, registry } = await fixture();
  await cp(join(root, 'south'), join(root, 'regional/apps/api'), { recursive: true });
  await save('regional/apps/api/package.json', '{}');
  await save(
    'regional/apps/site/package.json',
    '{"dependencies":{"@workspace/api-client":"workspace:*"}}',
  );
  await save(
    'regional/srijika.workspace.json',
    JSON.stringify({
      version: 2,
      packageManager: 'pnpm',
      apps: [
        { id: 'api', root: 'apps/api', kind: 'api', host: 'localhost', mount: '/api' },
        {
          id: 'site',
          root: 'apps/site',
          kind: 'next',
          host: 'localhost',
          mount: '/',
          service: 'api',
        },
      ],
    }),
  );
  await save(
    'regional/srijika.backend.json',
    JSON.stringify({
      version: 1,
      target: 'python',
      mode: 'managed',
      adapter: 'asgi',
      database: 'postgres',
      auth: 'custom',
      apps: ['site'],
    }),
  );
  const file = 'regional/apps/site/src/Orders.tsx';
  await save(
    file,
    [
      "fetch('/api/orders/123/cancel', { method: 'POST' });",
      "fetch(active ? '/api/orders' : '/api/orders/123');",
      "fetch(active ? '/api/orders' : '/missing');",
    ].join('\n'),
  );
  const service = {
    id: 'regional',
    kind: 'service',
    root: 'regional',
    mount: '/region',
    dependsOn: [],
    storageMappings: mappings,
  };
  await registry([...apps, service]);
  const graph = await loadWorkspaceGraph(root);
  const local = (index: number) => 'regional::request/apps/site/src/Orders.tsx#' + index;
  const page = (current: WorkspaceGraph, index: number) =>
    workspaceGraphPage(current, { node: local(index), traceStorage: 'forward' });
  const adapter = 'regional::mixed/storage/external/mysql/archive';
  expect(
    graph.edges.some(
      (edge) => edge.from === local(1) && edge.to === 'regional::orders/contract/cancel',
    ),
  ).toBe(true);
  const trace = page(graph, 1);
  expect(trace.unresolved).toBe(false);
  expect(ids(trace)).toContain(adapter);
  expect(trace.items.find((item) => 'from' in item && item.from === local(1))).toMatchObject({
    kind: 'endpoint',
    to: 'regional::orders/contract/cancel',
    reason: 'Matches local route',
    certainty: 'inferred',
    location: { file, line: 1 },
  });
  expect(ids(reverse(graph, adapter))).toEqual([
    adapter,
    'regional::orders/handler/cancel',
    'regional::orders/contract/cancel',
    local(1),
  ]);
  for (const index of [2, 3]) {
    expect(page(graph, index).unresolved).toBe(true);
    expect(ids(page(graph, index))).not.toContain('regional::mixed/storage/postgres');
  }
  await registry([
    ...apps.map((app) => (app.id === 'north' ? { ...app, mount: '/' } : app)),
    service,
  ]);
  const overlap = await loadWorkspaceGraph(root);
  expect(page(overlap, 1).unresolved).toBe(true);
  expect(ids(page(overlap, 1))).not.toContain(adapter);
  expect(ids(reverse(overlap, adapter))).not.toContain(local(1));
});

it('follows a registered alias and stops at an externally handled route', async () => {
  const { root, save } = await fixture();
  const file = 'north/srijika.bindings.json';
  const bindings = JSON.parse(await readFile(join(root, file), 'utf8')) as Record<string, unknown>;
  await save(
    file,
    JSON.stringify({
      ...bindings,
      routes: [
        {
          access: 'managed',
          method: 'POST',
          path: '/api/orders/:id/void',
          operation: 'orders.cancel',
        },
        { access: 'external', method: 'GET', path: '/api/orders/feed/all', owner: 'orders' },
      ],
    }),
  );
  await save(
    'web/src/Orders.tsx',
    [
      "fetch('/north/api/orders/123/void', {method: 'POST'});",
      "fetch('/north/api/orders/feed/all');",
    ].join('\n'),
  );
  const graph = await loadWorkspaceGraph(root);
  expect(forward(graph, 1).items[1]).toMatchObject({
    kind: 'route',
    label: 'POST /api/orders/:id/void',
    location: { file },
  });
  expect(ids(forward(graph, 1))).toContain('north::orders/handler/cancel');
  expect(forward(graph, 2).unresolved).toBe(true);
  expect(ids(forward(graph, 2))).not.toContain('north::mixed/storage/postgres');
});

it('stops at ambiguous, dynamic, missing and withheld evidence', async () => {
  const { root, save, registry } = await fixture();
  const graph = await loadWorkspaceGraph(root);
  for (const index of [4, 5]) {
    const page = forward(graph, index);
    expect(page.unresolved).toBe(true);
    expect(page.items.some((item) => item.kind === 'handler' || item.kind === 'storage')).toBe(
      false,
    );
  }
  expect(forward(graph, 5).items).toContainEqual(
    expect.objectContaining({ label: 'Ambiguous mounted request' }),
  );
  await registry(apps.map((app) => (app.id === 'south' ? { ...app, mount: '/north' } : app)));
  const ambiguous = forward(await loadWorkspaceGraph(root), 1);
  expect(ambiguous.unresolved).toBe(true);
  expect(ids(ambiguous).every((id) => id.startsWith('shop::'))).toBe(true);
  await registry(apps);
  await rm(join(root, 'north/srijika.database.json'));
  const missing = forward(await loadWorkspaceGraph(root), 1);
  expect(missing.unresolved).toBe(true);
  expect(missing.items.some((item) => item.kind === 'uncertain')).toBe(true);
  expect(ids(missing)).not.toContain('north::mixed/database');
  await save(
    'south/srijika.disclosure.json',
    JSON.stringify({
      version: 1,
      excludePaths: ['src/features/orders/operations/cancel'],
      excludeText: ['ledger-store'],
    }),
  );
  const hidden = await loadWorkspaceGraph(root);
  expect(forward(hidden, 2)).toMatchObject({ unresolved: true, requiresFullVerification: true });
  expect(JSON.stringify(hidden)).not.toMatch(/cancel\.py|ledger-store/);
});

it('bounds CLI and read-only pages and invalidates cursors when the saved driver changes', async () => {
  const { root, save } = await fixture();
  const graph = await loadWorkspaceGraph(root);
  const query = { node: request(2), traceStorage: 'forward' as const, limit: 3 };
  const page = workspaceGraphPage(graph, query);
  expect(page.nextOffset).toBe(3);
  expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThan(2048);
  expect(() => workspaceGraphPage(graph, { ...query, limit: 101 })).toThrow();
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    expect(
      await runSrijikaCli([
        'workspace',
        'graph',
        root,
        '--trace-storage',
        'forward',
        '--node',
        query.node,
        '--limit',
        '3',
        '--json',
      ]),
    ).toBe(0);
    expect(JSON.parse(String(output.mock.lastCall?.[0]))).toEqual(page);
  } finally {
    output.mockRestore();
  }
  const server = createSrijikaMcpServer({ projectRoot: root, profile: 'context' });
  const client = new Client({ name: 'storage-tests', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  try {
    const result = await client.callTool({ name: 'srijika_workspace_graph', arguments: query });
    expect(result.structuredContent).toEqual(page);
  } finally {
    await client.close();
    await server.close();
  }
  const cursor = { ...query, revision: page.revision, offset: page.nextOffset! };
  expect(workspaceGraphPage(graph, cursor).items).toEqual(forward(graph, 2).items.slice(3, 6));
  await save('south/srijika.database.json', '{"version":1,"driver":"sqlite"}');
  const changed = await loadWorkspaceGraph(root);
  expect(() => workspaceGraphPage(changed, cursor)).toThrow(/revision/);
  expect(ids(forward(changed, 2))).toContain('south::mixed/storage/sqlite');
});

it('rejects credential-bearing or conflicting external mappings without reflecting input', () => {
  const mapping = mappings[0]!;
  for (const storageMappings of [
    [{ ...mapping, provider: 'mysql://user:private-value@example.invalid' }],
    [{ ...mapping, url: 'private-value' }],
    [mapping, mapping],
    [{ ...mapping, databaseRef: 'primary' }],
    [mapping, { ...mapping, operation: 'orders.copy', provider: 'different' }],
  ])
    expect(() =>
      parseMixedWorkspace(JSON.stringify({ version: 3, apps: [{ ...apps[0], storageMappings }] })),
    ).toThrow(/^(?!.*private-value).+$/);
});
