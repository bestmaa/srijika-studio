import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it } from 'vitest';
import { architectureImpact } from '../src/backend/architecture-impact.js';
import { BackendImpactIndex, traceImpact } from '../src/backend/impact.js';
import { planBackendMigration } from '../src/backend/migrations.js';
import { operatorGraph } from '../src/backend/operator-graph.js';
import { createServiceWorkspace } from '../src/backend/workspace.js';
import { loadBackendImpact } from '../src/backend/workspace-impact.js';

const examples = fileURLToPath(new URL('../../../examples/python-gateway/', import.meta.url));
const roots: string[] = [];
async function temp() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'python-graph-')));
  roots.push(root);
  return root;
}
afterEach(async () => {
  await Promise.all(roots.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

it('follows a sales field through an implementation, worker, migration, browser and named tests', async () => {
  const root = join(await temp(), 'shop');
  const api = join(root, 'apps/api');
  await createServiceWorkspace(root, 'sqlite', ['admin', 'seller']);
  await rm(join(api, 'src'), { recursive: true, force: true });
  await cp(examples, api, { recursive: true });
  await mkdir(join(api, 'tests'));
  await writeFile(
    join(api, 'tests/test_sales.py'),
    'from worker import summarize as report\n\ndef test_sales():\n    assert report({"morning": 1, "evening": 2})["gross"] == 3\n',
  );
  await writeFile(
    join(root, 'apps/seller/app/page.jsx'),
    "import { createClient } from '@workspace/api-client';\nconst client = createClient({ baseUrl: '/api' });\nexport const latest = (id) => client.orders.read(id);\n",
  );
  await planBackendMigration(api, { target: 'python' });
  const index = new BackendImpactIndex();
  const load = async (cache?: BackendImpactIndex) =>
    (await loadBackendImpact(root, cache, 'python')).graph;
  const graph = await load(index);
  expect(graph.edges.every((e) => e.provenance === 'observed')).toBe(true);
  const downstream = traceImpact(graph, 'orders/field/morning', 'downstream', { limit: 100 }).items;
  const ids = downstream.map((i) => i.node.id);
  expect(ids).toEqual(
    expect.arrayContaining([
      'orders/operation/summary',
      'migration/000001',
      'screen/admin/orders',
      'screen/seller/apps/seller/app/page.jsx',
      'adapter/python',
    ]),
  );
  expect(downstream.find((i) => i.node.label === 'test_sales')?.node.location).toMatchObject({
    file: 'apps/api/tests/test_sales.py',
    line: 3,
    column: 5,
  });
  expect(downstream.find((i) => i.node.label === 'summarize')?.node.location).toMatchObject({
    file: 'apps/api/worker.py',
    line: 9,
  });
  const upstream = traceImpact(graph, 'orders/operation/summary', 'upstream', { limit: 100 }).items;
  expect(upstream.map((i) => i.node.id)).toEqual(
    expect.arrayContaining([
      'provider/authenticate',
      'orders/guard/operator',
      'orders/implementation/summary',
      'gateway/sales',
    ]),
  );
  const source = graph.edges.find(
    (e) => e.reason === 'Reads or writes Python row field' && e.to === 'orders/field/morning',
  );
  expect(source).toMatchObject({
    provenance: 'observed',
    location: { file: 'apps/api/src/features/orders/operations/summary/summary.py', line: 10 },
  });
  expect(graph.edges.find((e) => e.reason === 'Starts Python worker')?.location.line).toEqual(18);
  expect(
    graph.edges.find((e) => e.reason === 'Calls typed gateway' && e.to === 'gateway/sales')
      ?.location.line,
  ).toEqual(11);
  expect(graph.edges.find((e) => e.reason === 'Imports Python symbol')?.location.line).toEqual(1);
  expect(
    graph.nodes.some((n) => n.kind === 'uncertain' && n.location.file === 'apps/api/client.py'),
  ).toBe(true);
  const fields = {
    morning: {
      type: 'integer' as const,
      nullable: false,
      writable: true,
      filter: false,
      sort: false,
      read: true,
      write: false,
    },
  };
  const allowed = { orders: { operations: { read: { fields } } } };
  const view = operatorGraph(graph, allowed, ['admin']);
  expect(view.nodes.map((n) => n.id)).toEqual(
    expect.arrayContaining(['screen/admin/orders', 'orders/field/morning', 'orders/client/read']),
  );
  expect(JSON.stringify(view)).not.toMatch(
    /worker|app[s]\/|\.py|seller|summary|gross|gateway|operator|evening|Bearer/iu,
  );
  expect(operatorGraph(graph, {}, ['admin']).nodes).toEqual([]);
  await writeFile(
    join(api, 'tests/test_sales.py'),
    'import worker as local\n\ndef test_shift():\n    assert local.summarize({"morning": 2, "evening": 3})["gross"] == 5\n',
  );
  const changed = await load(index);
  expect(changed.revision).not.toEqual(graph.revision);
  expect(changed).toEqual(await load());
  expect(changed.nodes.some((n) => n.label === 'test_sales')).toBe(false);
  expect(changed.nodes.some((n) => n.label === 'test_shift')).toBe(true);
  expect(
    changed.edges.find((e) => e.reason === 'References imported Python symbol')?.location.line,
  ).toEqual(4);
  expect(operatorGraph(changed, allowed, ['admin'])).toEqual(view);
});

it('links a literal request to both a registered alias and its operation', async () => {
  const root = await temp();
  await cp(examples, root, { recursive: true });
  const config = join(root, 'srijika.bindings.json');
  const stored = JSON.parse(await readFile(config, 'utf8')) as Record<string, unknown>;
  await writeFile(
    config,
    JSON.stringify({
      ...stored,
      routes: [
        {
          method: 'POST',
          path: '/api/orders/:id/report',
          access: 'managed',
          operation: 'orders.summary',
        },
      ],
    }),
  );
  await writeFile(
    join(root, 'request.py'),
    'from srijika_service import Request as Query\n\napi=Query("POST", "/api/orders/aaaaaaaa-1111-4444-8888-bbbbbbbbbbbb/report", {})\n',
  );
  const { graph } = await loadBackendImpact(root, undefined, 'python');
  const matches = traceImpact(graph, 'file/request.py', 'upstream', { limit: 100 }).items;
  expect(matches.find((i) => i.node.kind === 'route')?.path[0]?.location).toMatchObject({
    file: 'request.py',
    line: 3,
    column: 5,
  });
  expect(matches.some((i) => i.node.id === 'orders/operation/summary')).toBe(true);
});

it('records manual connections to exact Python source paths and distinguishes their provenance', async () => {
  const root = await temp();
  await cp(examples, root, { recursive: true });
  await writeFile(
    join(root, 'srijika.connections.json'),
    JSON.stringify({
      version: 1,
      nodes: [],
      edges: [
        {
          from: 'file/client.py',
          to: 'orders/contract/summary',
          reason: 'Submits the order',
          file: 'client.py',
          line: 20,
        },
      ],
    }),
  );
  const { graph } = await loadBackendImpact(root, undefined, 'python');
  const hits = traceImpact(graph, 'file/client.py', 'upstream', { limit: 100 }).items;
  expect(hits.find((i) => i.node.id === 'orders/contract/summary')?.path[0]).toMatchObject({
    provenance: 'reviewed',
    location: { file: 'client.py', line: 20 },
  });
});

it('keeps unresolved imports visible, accepts reviewed dynamic edges and ignores external library changes in IDs', async () => {
  const root = await temp();
  const worker = join(root, 'worker.py');
  const code = (library: string) =>
    'from importlib import import_module\nimport ' +
    library +
    '\n\ndef report(name):\n    return import_module(name)\n\nraise RuntimeError("never executed")\n';
  await writeFile(worker, code('flask'));
  await writeFile(join(root, 'totals.py'), 'def add():\n    pass\n');
  const index = new BackendImpactIndex();
  const first = (await architectureImpact(root, 'python', index)).graph;
  expect(first.nodes.find((n) => n.kind === 'uncertain')).toMatchObject({
    label: 'Unresolved dynamic Python import',
    location: { line: 5, file: 'worker.py' },
  });
  const key = (await architectureImpact(root, 'python', index)).graph.nodes.find(
    (n) => n.label === 'report',
  )?.id;
  expect(key).toBeTruthy();
  await writeFile(worker, code('starlette'));
  await writeFile(
    join(root, 'srijika.python.json'),
    JSON.stringify({ version: 1, edges: [{ file: 'worker.py', line: 5, targets: ['totals.py'] }] }),
  );
  const updated = (await architectureImpact(root, 'python', index)).graph;
  expect(updated.nodes.find((n) => n.label === 'report')?.id).toEqual(key);
  expect(updated.nodes.some((n) => n.kind === 'uncertain')).toBe(false);
  expect(updated.edges.find((e) => e.provenance === 'reviewed')).toMatchObject({
    location: { line: 5, file: 'worker.py' },
  });
  expect(updated).toEqual((await architectureImpact(root, 'python')).graph);
  await writeFile(worker, 'def report():\n    pass\n');
  await expect(architectureImpact(root, 'python')).rejects.toThrow(/stale Python/);
});
