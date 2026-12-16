import { mkdtemp, realpath, mkdir, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { it, expect } from 'vitest';
import { createServiceWorkspace } from '../src/backend/workspace.js';
import { focusImpact } from '../src/backend/context.js';
import { exportBackend } from '../src/backend/export.js';
import { loadBackendImpact } from '../src/backend/workspace-impact.js';
import { BackendImpactIndex, traceImpact } from '../src/backend/impact.js';

it('links two UIs and their tests to a custom route and a changing column', async () => {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'source-context-')));
  const root = join(parent, 'shop');
  async function put(path: string, source: string) {
    const full = join(root, path);
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, source);
  }
  try {
    await createServiceWorkspace(root, 'sqlite', ['cashier', 'kitchen']);
    const index = new BackendImpactIndex();
    const handler = 'apps/api/src/features/orders/summary.ts';
    await put(
      handler,
      [
        "import orders from './orders.resource.js';",
        "import {Hono as Router} from 'hono';",
        'const summary=new Router();',
        "summary.get('/summary/:id', c=>c.json(orders.fields.note));",
      ].join('\n'),
    );
    for (const app of ['cashier', 'kitchen']) {
      const base = 'apps/' + app + '/';
      await put(
        base + 'tsconfig.json',
        JSON.stringify({ compilerOptions: { paths: { '@/*': ['./app/*'] } } }),
      );
      await put(base + 'app/shared/money.ts', 'export const currency="EUR";');
      await put(
        base + 'app/useSummary.ts',
        "import {currency} from '@/shared/money';\nexport function useSummary(){return fetch('/summary/41?key=not-for-output')}",
      );
      await put(
        base + 'app/Table.tsx',
        "import {useSummary} from './useSummary'; export function Table(){return useSummary()}",
      );
      await put(base + 'test/table.spec.ts', "import '../app/Table.js';");
    }
    const first = (await loadBackendImpact(root, index)).graph;
    expect(first).toEqual((await loadBackendImpact(root, index)).graph);
    expect(JSON.stringify(first)).not.toContain('not-for-output');
    const review = focusImpact(first, 'orders/field/note', {
      bytes: 90000,
      limit: 100,
    });
    expect(review.tests).toEqual([
      'file/apps/cashier/test/table.spec.ts',
      'file/apps/kitchen/test/table.spec.ts',
    ]);
    const affected = traceImpact(first, 'orders/field/note', 'downstream', { limit: 100 });
    for (const app of ['cashier', 'kitchen']) {
      const hit = affected.items.find(
        (h) => h.node.id === 'file/apps/' + app + '/test/table.spec.ts',
      );
      expect(hit?.node.kind).toBe('test');
      expect(hit?.path.some((step) => step.reason === 'Matches local route')).toBe(true);
      const sources = traceImpact(first, 'file/apps/' + app + '/app/Table.tsx', 'upstream');
      expect(sources.items.some((h) => h.node.kind === 'shared')).toBe(true);
    }
    const resource = 'apps/api/src/features/orders/orders.resource.ts';
    await put(resource, (await readFile(join(root, resource), 'utf8')).replace('note:', 'status:'));
    await rm(join(root, 'apps/kitchen/test/table.spec.ts'));
    const { graph } = await loadBackendImpact(root, index);
    expect(graph).toEqual((await loadBackendImpact(root)).graph);
    expect(graph.nodes.some((n) => n.id === 'orders/field/note')).toBe(false);
    expect(
      traceImpact(graph, 'orders/field/status', 'downstream', { limit: 100 }).items.filter(
        (h) => h.node.kind === 'test',
      ),
    ).toHaveLength(1);
    expect(graph.nodes.find((n) => n.kind === 'route')?.location.line).toBe(4);
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
}, 30000);

it('separates uncertain requests and supports explicit connections with cycles', async () => {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'source-context-')));
  const root = join(parent, 'shop');
  try {
    await createServiceWorkspace(root, 'sqlite', ['kitchen']);
    const file = 'apps/kitchen/app/useCustom.ts';
    await writeFile(join(root, file), 'export const load=(url:string)=>fetch(url);');
    const { graph } = await loadBackendImpact(root);
    expect(graph.nodes.some((n) => n.kind === 'uncertain')).toBe(true);
    const id = 'request/' + file + '#1';
    await writeFile(
      join(root, 'srijika.connections.json'),
      JSON.stringify({
        version: 1,
        nodes: [],
        edges: [
          { from: id, to: 'orders/contract/list', file, line: 1, reason: 'Uses dynamic URL' },
          { from: 'orders/contract/list', to: id, file, line: 1, reason: 'Documents caller' },
        ],
      }),
    );
    const connected = (await loadBackendImpact(root)).graph;
    const items = traceImpact(connected, 'orders/field/note', 'downstream').items;
    expect(items.filter((i) => i.node.id === id)).toHaveLength(1);
    expect(items.some((i) => i.node.id === 'file/' + file)).toBe(true);
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});

it('traces copied browser clients and generated React hooks to enabled operations and tests', async () => {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'consumer-context-')));
  const root = join(parent, 'shop');
  try {
    await createServiceWorkspace(root, 'sqlite', ['cashier', 'kitchen']);
    const api = join(root, 'apps/api');
    const contract = await exportBackend(api, undefined, { react: true });
    const read = (name: string) => readFile(join(api, contract.directory, name), 'utf8');
    const browser = join(root, 'apps/kitchen/app'),
      react = join(root, 'apps/cashier/app');
    await writeFile(join(browser, 'client.mjs'), await read('client.mjs'));
    await writeFile(
      join(browser, 'queue.mjs'),
      "import {createClient as connect} from './client.mjs'; const service=connect({baseUrl:location.origin}); export const queue=()=>service.orders.list();",
    );
    await writeFile(join(react, 'client.ts'), await read('client.ts'));
    await writeFile(join(react, 'hooks.ts'), await read('hooks.ts'));
    await writeFile(
      join(react, 'useOrders.ts'),
      [
        "import {createClient} from './client.js';",
        "import {createHooks as bind} from './hooks.js';",
        'const client=createClient({baseUrl:location.origin});',
        'const orders=bind(client);',
        'export function useOrders(){return orders.orders.useList()}',
      ].join('\n'),
    );
    await writeFile(join(react, 'useOrders.test.ts'), "import './useOrders';");
    await writeFile(
      join(react, 'other.ts'),
      "import {createHooks} from 'another-package'; const other=createHooks(); other.orders.useList();",
    );
    const { graph } = await loadBackendImpact(root);
    const files = traceImpact(graph, 'orders/field/note', 'downstream', {
      limit: 100,
    }).items.map((h) => h.node.id);
    expect(files).toContain('file/apps/kitchen/app/queue.mjs');
    expect(files).toContain('file/apps/cashier/app/useOrders.test.ts');
    expect(files).not.toContain('file/apps/cashier/app/other.ts');
    expect(
      graph.edges.find(
        (edge) =>
          edge.from === 'screen/cashier/apps/cashier/app/useOrders.ts' &&
          edge.to === 'orders/client/list',
      )?.location.line,
    ).toBe(5);
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});
