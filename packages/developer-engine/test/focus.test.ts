import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { loadProjectImpact } from '../src/backend/context.js';
import { searchFocusedContext } from '../src/backend/focus.js';
import {
  digest,
  sourceAt,
  type BackendImpactGraph,
  type ImpactNode,
} from '../src/backend/impact.js';

async function project() {
  const root = await mkdtemp(join(tmpdir(), 'focused-search-'));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  async function write(file: string, source: string) {
    const path = join(root, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, source);
  }
  return { root, write };
}

function node(
  file: string,
  kind: ImpactNode['kind'],
  label: string,
  id = 'file/' + file,
): ImpactNode {
  return { id, kind, label, location: sourceAt(file) };
}

function graph(
  nodes: ImpactNode[],
  edges: [from: ImpactNode, to: ImpactNode][],
): BackendImpactGraph {
  return {
    nodes,
    edges: edges.map(([from, to]) => ({
      from: from.id,
      to: to.id,
      location: from.location,
      reason: 'Imports source',
    })),
    revision: digest(JSON.stringify({ nodes, edges })),
  };
}

function refundGraph() {
  const main = node('src/features/payments/slots/café/issueRefund.ts', 'logic', 'issueRefund');
  const contract = node('src/contracts/refund.ts', 'contract', 'RefundBody', 'refund/contract');
  const caller = node('src/features/orders/return.ts', 'logic', 'OrderReturn');
  const test = node('tests/order-return.spec.ts', 'test', 'OrderReturnSpec');
  const unrelated = node('tests/inventory.spec.ts', 'test', 'InventorySpec');
  const snapshot = graph(
    [main, contract, caller, test, unrelated],
    [
      [test, caller],
      [caller, main],
      [main, caller],
      [main, contract],
    ],
  );
  return { main, contract, caller, test, unrelated, snapshot };
}

async function search(...args: Parameters<typeof searchFocusedContext>) {
  const page = await searchFocusedContext(...args);
  if (!('compact' in page)) throw new Error('Expected a compact result.');
  return page;
}

it('ranks a mixed-case goal with Unicode and includes contracts, callers, and affected tests through cycles', async () => {
  const { root } = await project();
  const { snapshot, main, caller, test, contract, unrelated } = refundGraph();
  const goal = 'Where can Cafe\u0301 issue REFUNDS';
  const page = await search(root, snapshot, goal);
  expect(page.items[0]).toEqual([
    null,
    'logic',
    main.location.file,
    1,
    1,
    'src/features/payments/slots/café',
    'match',
    null,
    0,
  ]);
  expect(page.items).toEqual(
    expect.arrayContaining([
      [null, 'logic', caller.location.file, 1, 1, 'src/features/orders', 'caller', main.id, 1],
      [contract.id, 'contract', contract.location.file, 1, 1, 'src/contracts', 'uses', main.id, 1],
      [null, 'test', test.location.file, 1, 1, 'tests', 'caller', main.id, 2],
    ]),
  );
  expect(page.items.map((row) => row[2])).not.toContain(unrelated.location.file);
  expect(page.coverage.tests).toEqual({ total: 1, included: 1 });
  expect(page.items).toHaveLength(4);
  expect(await search(root, snapshot, 'Who can show the umlaut?')).toMatchObject({
    total: 0,
    items: [],
  });
  expect(await search(root, snapshot, 'Where are the')).toMatchObject({ total: 0, items: [] });
});

it('uses disclosure rules before scoring or following edges and reauthorizes expansion', async () => {
  const { root, write } = await project();
  const { snapshot, main, caller } = refundGraph();
  const goal = 'issue refund';
  const page = await search(root, snapshot, goal);
  const layer = { layer: 2, expand: caller.id, revision: page.revision };
  expect(await searchFocusedContext(root, snapshot, goal, layer)).toMatchObject({
    origin: main.id,
    item: caller.id,
    hops: [{ id: caller.id, direction: 'caller' }],
  });
  await expect(searchFocusedContext(root, snapshot, 'different goal', layer)).rejects.toThrow(
    'Stale focus revision',
  );
  await write(
    'src/features/orders/srijika.disclosure.json',
    JSON.stringify({ version: 1, excludePaths: ['return.ts'] }),
  );
  const next = await search(root, snapshot, goal);
  expect(next).toMatchObject({
    restricted: true,
    omitted: { withheld: 4 },
    coverage: { tests: { total: 0 } },
  });
  expect(JSON.stringify(next)).not.toContain(caller.location.file);
  expect(await search(root, snapshot, 'OrderReturn')).toMatchObject({ total: 1 });
  await expect(searchFocusedContext(root, snapshot, goal, layer)).rejects.toThrow(
    'Stale focus revision',
  );
  await expect(
    searchFocusedContext(root, snapshot, goal, { ...layer, revision: next.revision }),
  ).rejects.toThrow('accessible item');
});

it('discovers renamed paths from saved source and returns evidence only when requested', async () => {
  const { root, write } = await project();
  await write('srijika.config.json', '{}');
  await write('src/amberGateway.ts', 'export const gateway = 1;');
  await write('src/request.ts', "import { gateway } from './amberGateway';\nexport { gateway };\n");
  const goal = 'amber gateway';
  const load = async () => (await loadProjectImpact(root, undefined, { cache: 'off' })).graph;
  const old = await load();
  const page = await search(root, old, goal);
  const request = { layer: 3, expand: 'file/src/request.ts', revision: page.revision };
  expect(JSON.stringify(page)).not.toMatch(/excerpt|import \{/);
  expect(await searchFocusedContext(root, old, goal, request)).toMatchObject({
    item: request.expand,
    evidence: [{ status: 'source', excerpt: "'./amberGateway'" }],
  });
  await rename(join(root, 'src/amberGateway.ts'), join(root, 'src/indigoGateway.ts'));
  await write(
    'src/request.ts',
    "import { gateway } from './indigoGateway';\nexport { gateway };\n",
  );
  const updated = await load();
  expect(await search(root, updated, 'amber')).toMatchObject({ total: 0, items: [] });
  expect((await search(root, updated, 'indigo')).items[0]?.[2]).toBe('src/indigoGateway.ts');
  await expect(searchFocusedContext(root, updated, goal, request)).rejects.toThrow(
    'Stale focus revision',
  );
});

it('packs diverse ownership and categories under a UTF-8 budget and counts omitted rows', async () => {
  const { root } = await project();
  const { main, snapshot } = refundGraph();
  const oversized = node(
    'src/features/payments/oversized.ts',
    'logic',
    'Refund',
    'oversized/' + '🍊'.repeat(500),
  );
  const unicode = node('src/features/ñ/受付.ts', 'logic', 'Refund');
  const nodes = [...snapshot.nodes, oversized, unicode];
  const input = { ...snapshot, nodes, revision: digest(JSON.stringify(nodes)) };
  const page = await search(root, input, 'refund', { tokens: 256, limit: 10 });
  expect(page.items.map((row) => row[2])).toEqual(
    expect.arrayContaining([main.location.file, unicode.location.file]),
  );
  expect(page.coverage.owners.included).toBeGreaterThan(1);
  expect(page.omitted.budget).toBeGreaterThan(0);
  expect(page.items.map((row) => row[2])).not.toContain(oversized.location.file);
  expect(page.total).toBe(page.items.length + page.omitted.budget + page.omitted.limit);
  const bytes = Buffer.byteLength(JSON.stringify(page));
  expect(bytes).toBeLessThanOrEqual(256 * 3);
  expect(page.budget.estimatedTokens).toBe(Math.ceil(bytes / 3));
  expect(await search(root, input, 'refund', { tokens: 4000, limit: 2 })).toMatchObject({
    omitted: { limit: 4, budget: 0 },
  });
  expect(await search(root, input, 'refund', { tokens: 4000 })).toMatchObject({
    omitted: { limit: 0, budget: 0 },
  });
  await expect(search(root, input, 'refund', { tokens: 255 })).rejects.toThrow('256 to 16384');
});

it('keeps tied ranks and packing stable across repeated reads and graph insertion orders', async () => {
  const { root } = await project();
  const files = Array.from({ length: 80 }, (_, index) =>
    node(
      `src/features/owner-${index % 10}/archive-${index.toString().padStart(2, '0')}.ts`,
      'logic',
      'Archive',
    ),
  );
  const snapshot = graph(files, []);
  const options = { tokens: 450, limit: 8 };
  const first = await search(root, snapshot, 'Archive', options);
  expect(first.items[0]?.[2]).toBe('src/features/owner-0/archive-00.ts');
  for (const sample of [snapshot, { ...snapshot, nodes: [...files].reverse() }]) {
    expect(await search(root, sample, 'Archive', options)).toEqual(first);
  }
});

it('accepts a row at the exact UTF-8 cap and skips it at one byte over', async () => {
  const { root } = await project();
  const entry = node('src/boundary.ts', 'contract', 'Boundary', 'boundary/' + 'é'.repeat(120));
  const goal = 'boundary';
  const probe = await search(root, graph([entry], []), goal, { tokens: 999 });
  const cap = 256 * 3;
  const padding = 'a'.repeat(cap - Buffer.byteLength(JSON.stringify(probe)));
  const item = { ...entry, id: entry.id + padding };
  const boundary = await search(root, graph([item], []), goal, { tokens: 256 });
  expect(Buffer.byteLength(JSON.stringify(boundary))).toBe(cap);
  expect(boundary.items).toHaveLength(1);
  const over = await search(root, graph([{ ...item, id: item.id + 'x' }], []), goal, {
    tokens: 256,
  });
  expect(over).toMatchObject({ omitted: { budget: 1 }, items: [] });
});

it('continues dependency details with the same revision and enforces the detail budget', async () => {
  const { root } = await project();
  const { snapshot, main } = refundGraph();
  const goal = 'issue refund';
  const page = await search(root, snapshot, goal);
  const request = { layer: 4, expand: main.id, revision: page.revision, limit: 1 };
  const first = await searchFocusedContext(root, snapshot, goal, request);
  const second = await searchFocusedContext(root, snapshot, goal, { ...request, offset: 1 });
  expect(first).toMatchObject({ layer: 4, nextOffset: 1, items: [expect.any(Object)] });
  expect(second).toMatchObject({ layer: 4, offset: 1, items: [expect.any(Object)] });
  expect(first).not.toEqual(second);

  const long = node('src/long.ts', 'logic', 'Boundary', 'boundary/' + 'é'.repeat(700));
  const longGraph = graph([long], []);
  const longPage = await search(root, longGraph, 'boundary');
  await expect(
    searchFocusedContext(root, longGraph, 'boundary', {
      layer: 2,
      expand: long.id,
      revision: longPage.revision,
      tokens: 256,
    }),
  ).rejects.toThrow('Increase --tokens');
});
