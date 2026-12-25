import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { visibleContext } from '../src/backend/context-visibility.js';
import { loadProjectImpact, readContextPath } from '../src/backend/context.js';
import { layerRelationship } from '../src/backend/context-layer-relationship.js';
import { digest, sourceAt, type BackendImpactGraph } from '../src/backend/impact.js';

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'relationship-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const save = async (file: string, text: string) => {
    const path = join(root, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
  };
  return { root, save };
}

async function relationship(
  root: string,
  graph: BackendImpactGraph,
  origin: string,
  target: string,
) {
  const { graph: visible } = await visibleContext(root, graph);
  const path = await readContextPath(root, graph, origin, target, { revision: visible.revision });
  return { path, result: await layerRelationship(root, visible, path) };
}

it('projects the winning branch with per-hop direction, status and owners, without the source locations', async () => {
  const { root, save } = await fixture();
  await save('srijika.config.json', '{}');
  const prefix = 'src/features/cart/slots/summary/parts/row/';
  await save(prefix + 'entry.ts', "import './right';\nimport './left';\n");
  for (const sibling of ['right', 'left'])
    await save(prefix + sibling + '.ts', "import '../../../../../../shared/ui/price/price';\n");
  await save('src/shared/ui/price/price.ts', "throw new Error('Do not execute project code');");
  const { graph } = await loadProjectImpact(root, undefined, { cache: 'off' });
  const origin = 'file/' + prefix + 'entry.ts';
  const target = 'file/src/shared/ui/price/price.ts';
  const { path, result } = await relationship(root, graph, origin, target);
  expect(
    result.hops.map(({ id, direction, reason, status }) => ({ id, direction, reason, status })),
  ).toEqual(
    path.hops.map(({ id, relation, reason, status }) => ({
      id,
      direction: relation,
      reason,
      status,
    })),
  );
  expect(result.hops.map((hop) => hop.id)).toEqual(['file/' + prefix + 'left.ts', target]);
  expect(result.hops.map((hop) => hop.ownership)).toEqual([
    { status: 'inferred', owner: 'src/features/cart/slots/summary/parts/row' },
    { status: 'inferred', owner: 'src/shared/ui/price' },
  ]);
  expect(JSON.stringify(result)).not.toMatch(/right\.ts|location|excerpt|evidence|Do not execute/);
  const reverse = await relationship(root, graph, target, origin);
  expect(reverse.result.hops.map((hop) => hop.direction)).toEqual(['caller', 'caller']);
  expect((await relationship(root, graph, origin, target)).result).toEqual(result);
});

it('respects custom feature directories and keeps reviewed and inferred edges distinct', async () => {
  const { root, save } = await fixture();
  await save(
    'srijika.config.json',
    JSON.stringify({
      architecture: {
        profile: 'feature-slot-part-v1',
        featuresRoot: 'src/areas',
        slotsDirectory: 'regions',
      },
    }),
  );
  await save('src/start.ts', 'export const start = 1;');
  await save('src/areas/catalog/regions/search/read.ts', 'export const read = 1;');
  await save(
    'srijika.connections.json',
    JSON.stringify({
      version: 1,
      nodes: [],
      edges: [
        {
          from: 'file/src/start.ts',
          to: 'file/src/areas/catalog/regions/search/read.ts',
          file: 'src/start.ts',
          line: 1,
          reason: 'Loads catalog search',
        },
      ],
    }),
  );
  const { graph } = await loadProjectImpact(root, undefined, { cache: 'off' });
  const origin = 'file/src/start.ts',
    target = 'file/src/areas/catalog/regions/search/read.ts';
  const { result } = await relationship(root, graph, origin, target);
  expect(result.hops).toEqual([
    {
      id: target,
      direction: 'uses',
      reason: 'Loads catalog search',
      status: 'declared',
      ownership: { status: 'inferred', owner: 'src/areas/catalog/regions/search' },
    },
  ]);
  const reverse = await relationship(root, graph, target, origin);
  expect(reverse.result.hops[0]?.ownership).toEqual({ status: 'unknown' });
});

async function mixed() {
  const { root, save } = await fixture();
  await save(
    'srijika.workspace.json',
    JSON.stringify({
      version: 3,
      apps: [
        { id: 'shop', root: 'apps/store', kind: 'react', owner: 'sales' },
        { id: 'admin', root: 'apps/admin', kind: 'react', owner: 'support' },
      ],
    }),
  );
  await save('apps/store/srijika.config.json', '{}');
  await save('apps/admin/srijika.config.json', '{}');
  await save('apps/store/src/start.ts', "import './features/cart/cart';");
  await save('apps/store/src/features/cart/cart.ts', 'export const value=1;');
  await save('apps/admin/src/features/orders/orders.ts', 'export const value=2;');
  const graph: BackendImpactGraph = {
    revision: digest('mixed'),
    nodes: [
      {
        id: 'origin',
        kind: 'logic',
        label: 'origin',
        location: sourceAt('apps/store/src/start.ts'),
      },
      {
        id: 'view',
        kind: 'component',
        app: 'shop',
        label: 'cart',
        location: sourceAt('apps/store/src/features/cart/cart.ts'),
      },
      {
        id: 'endpoint',
        kind: 'route',
        app: 'admin',
        label: 'orders',
        location: sourceAt('apps/admin/src/features/orders/orders.ts'),
      },
    ],
    edges: [
      {
        from: 'origin',
        to: 'view',
        reason: 'Imports module',
        location: sourceAt('apps/store/src/start.ts'),
      },
      {
        from: 'view',
        to: 'endpoint',
        reason: 'Matches local route',
        location: sourceAt('apps/store/src/features/cart/cart.ts'),
      },
    ],
  };
  return { root, save, graph };
}

it('uses only the matching declared team in each app, including a selected mixed-workspace child', async () => {
  const { root, graph } = await mixed();
  const { result } = await relationship(root, graph, 'origin', 'endpoint');
  expect(result.hops.map((hop) => hop.ownership)).toEqual([
    { status: 'declared', app: 'shop', owner: 'sales', scope: 'src/features/cart' },
    { status: 'declared', app: 'admin', owner: 'support', scope: 'src/features/orders' },
  ]);
  expect(result.hops[1]?.status).toBe('inferred');
  const child = join(root, 'apps/store');
  const local = await loadProjectImpact(child, undefined, { cache: 'off' });
  const scoped = await relationship(
    child,
    local.graph,
    'file/src/start.ts',
    'file/src/features/cart/cart.ts',
  );
  expect(scoped.result.hops[0]?.ownership).toEqual(result.hops[0]?.ownership);
  expect(JSON.stringify(scoped.result)).not.toContain('support');
});

it('reports conflicting app identities instead of choosing one silently', async () => {
  const { root, graph } = await mixed();
  graph.nodes[2]!.app = 'shop';
  const { result } = await relationship(root, graph, 'origin', 'endpoint');
  expect(result.hops[1]?.ownership).toEqual({ status: 'unknown', conflict: true });
  expect(JSON.stringify(result)).not.toContain('support');
});

it('obeys child exclusions on the owner, selected node and relationship evidence', async () => {
  const { root, graph, save } = await mixed();
  const deny = (rules: object) =>
    save('apps/admin/srijika.disclosure.json', JSON.stringify({ version: 1, ...rules }));
  await deny({ excludeText: ['support'] });
  const { result } = await relationship(root, graph, 'origin', 'endpoint');
  expect(result.hops[1]?.ownership).toEqual({ status: 'unknown' });
  expect(JSON.stringify(result)).not.toContain('support');
  await deny({ excludePaths: ['src/features/orders'] });
  await expect(relationship(root, graph, 'origin', 'endpoint')).rejects.toThrow('accessible');
  await deny({ excludePaths: ['src/internal.ts'] });
  graph.edges[1]!.location = sourceAt('apps/admin/src/internal.ts');
  await expect(relationship(root, graph, 'origin', 'endpoint')).rejects.toThrow('accessible');
});

it('keeps the enclosing service and its member app distinct, and reports conflicting registries', async () => {
  const { root, save } = await fixture();
  const service = join(root, 'catalog');
  await save(
    'srijika.workspace.json',
    JSON.stringify({
      version: 3,
      apps: [{ id: 'catalog', root: 'catalog', kind: 'service', owner: 'platform' }],
    }),
  );
  await save(
    'catalog/srijika.workspace.json',
    JSON.stringify({
      version: 2,
      packageManager: 'pnpm',
      apps: [{ id: 'api', root: 'apps/api', kind: 'api', host: 'localhost', mount: '/api' }],
    }),
  );
  const file = 'apps/api/src/features/orders/operations/read/index.ts';
  await save('catalog/' + file, 'export const read = true;');
  const graph: BackendImpactGraph = {
    revision: digest('service'),
    nodes: [
      { id: 'request', label: 'request', kind: 'request', location: sourceAt('src/start.ts') },
      { id: 'action', label: 'read', kind: 'operation', app: 'api', location: sourceAt(file) },
    ],
    edges: [{ from: 'request', to: 'action', reason: 'Calls action', location: sourceAt(file) }],
  };
  const { result } = await relationship(service, graph, 'request', 'action');
  expect(result.hops[0]?.ownership).toEqual({
    status: 'declared',
    owner: 'platform',
    service: 'catalog',
    app: 'api',
    scope: 'src/features/orders/operations/read',
  });
  await save(
    'catalog/srijika.workspace.json',
    JSON.stringify({
      version: 3,
      apps: [{ id: 'api', root: 'apps/api', kind: 'api', owner: 'other' }],
    }),
  );
  const incompatible = await relationship(service, graph, 'request', 'action');
  expect(incompatible.result.hops[0]?.ownership).toEqual({ status: 'unknown', conflict: true });
  expect(JSON.stringify(incompatible.result)).not.toMatch(/other|platform/);
});

it('keeps unavailable registry and child configuration metadata out of the response', async () => {
  const { root, graph, save } = await mixed();
  await save(
    'srijika.disclosure.json',
    JSON.stringify({ version: 1, excludePaths: ['apps/admin/srijika.config.json'] }),
  );
  const scoped = await relationship(root, graph, 'origin', 'endpoint');
  expect(scoped.result.hops[1]?.ownership).toEqual({ status: 'unknown' });
  await save(
    'srijika.disclosure.json',
    JSON.stringify({ version: 1, excludePaths: ['srijika.workspace.json'] }),
  );
  const restricted = await relationship(root, graph, 'origin', 'endpoint');
  expect(restricted.result.hops.map((h) => h.ownership)).toEqual([
    { status: 'unknown' },
    { status: 'unknown' },
  ]);
  expect(JSON.stringify(restricted.result)).not.toMatch(/support|sales/);
});
