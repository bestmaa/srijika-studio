import { it, expect } from 'vitest';
import { taskBrief } from '../src/backend/task-brief.js';
import { decodeCompactFact, decodeCompactRef } from '../src/backend/context-compact.js';
import { packTaskContext, taskContextItemId } from '../src/backend/task-context.js';
import type { BackendImpactGraph, ImpactKind } from '../src/backend/impact.js';

function fixture() {
  const kinds: ImpactKind[] = [
    'field',
    'contract',
    'client',
    'test',
    'policy',
    'screen',
    'hook',
    'request',
    'route',
  ];
  const nodes = kinds.map((kind) => ({
    id: kind,
    kind,
    label: kind,
    location: { file: 'src/features/orders/' + kind + '.ts', line: 4, column: 3 },
  }));
  const graph: BackendImpactGraph = {
    revision: 'b'.repeat(64),
    nodes,
    edges: nodes
      .slice(1)
      .map(({ id, location }) => ({ from: id, to: 'field', reason: 'Uses field', location })),
  };
  return graph;
}

it('interleaves contracts, clients and checks, preserving every result across pages', () => {
  const graph = fixture();
  const all = taskBrief(graph, 'field');
  expect(taskBrief(graph, 'field', { filtered: true })).toMatchObject({
    verification: 'full-suite',
    warnings: 1,
  });
  expect(all).toMatchObject({
    owner: 'src/features/orders',
    verification: 'selected',
    tests: 1,
    warnings: 0,
    nextOffset: null,
  });
  expect(all.items.slice(0, 3)).toMatchObject([
    { kind: 'contract' },
    { kind: 'client' },
    { kind: 'test' },
  ]);
  let page = taskBrief(graph, 'field', { tokens: 256 });
  const seen: unknown[] = [];
  for (;;) {
    expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThanOrEqual(768);
    seen.push(...page.items);
    if (page.nextOffset === null) break;
    expect(page.nextOffset).toBeGreaterThan(page.offset);
    page = taskBrief(graph, 'field', {
      offset: page.nextOffset,
      revision: page.revision,
      tokens: 256,
    });
  }
  expect(seen).toEqual(all.items);
  expect(() => taskBrief(graph, 'client', { revision: page.revision })).toThrow(/changed/);
  expect(() => taskBrief(graph, 'field', { offset: 1 })).toThrow(/revision/);
  expect(() => taskBrief(graph, 'field', { tokens: 255 })).toThrow(/budget/);
});

it('requires full verification for unresolved dependencies even when indexed tests exist', () => {
  const graph = fixture();
  graph.nodes.push({
    id: 'unknown',
    label: 'Unresolved request',
    kind: 'uncertain',
    location: { file: 'dynamic.ts', line: 7, column: 1 },
  });
  const page = taskBrief(graph, 'field');
  expect(page).toMatchObject({ verification: 'full-suite', tests: 1, warnings: 1 });
  expect(page.items[0]).toMatchObject({ kind: 'warning' });
});

it('keeps ranked identities and source spans while prioritizing complete test coverage', async () => {
  const graph = fixture();
  graph.nodes.push({
    id: 'file/test/pricing.test.mjs',
    kind: 'test',
    label: 'pricing',
    location: { file: 'test/pricing.test.mjs', line: 2, column: 1 },
  });
  graph.edges.push(
    {
      from: 'file/test/pricing.test.mjs',
      to: 'field',
      reason: 'Tests field',
      location: { file: 'test/pricing.test.mjs', line: 3, column: 1 },
    },
    graph.edges[0]!,
  );
  const legacy = taskBrief(graph, 'field');
  const all = await packTaskContext(graph, 'field', { tokens: 4096 });
  expect(decodeCompactRef(all.target)).toEqual(legacy.target);
  expect(all.items.slice(0, 2)).toEqual([
    ['test', 'src/features/orders/test.ts'],
    ['test', 'test/pricing.test.mjs'],
  ]);
  expect(all.verification).toBe('selected');
  const decoded = all.items.filter((item) => item.length === 8).map(decodeCompactFact);
  for (const item of decoded) expect(legacy.items).toContainEqual(expect.objectContaining(item));
  expect(decoded.length).toBe(legacy.total - legacy.tests);
  expect(new Set(all.items.map(taskContextItemId)).size).toBe(all.total);

  const first = await packTaskContext(graph, 'field', { tokens: 256, limit: 1 });
  expect(first).toMatchObject({
    revision: all.revision,
    nextOffset: 1,
    verification: 'continue',
    omitted: { tests: 1, facts: decoded.length },
  });
  const seen = [...first.items];
  let page = first;
  while (page.nextOffset !== null) {
    expect(page.nextOffset).toBeGreaterThan(page.offset);
    page = await packTaskContext(graph, 'field', {
      offset: page.nextOffset,
      revision: page.revision,
      tokens: 256,
    });
    const bytes = Buffer.byteLength(JSON.stringify(page), 'utf8');
    expect(bytes).toBeLessThanOrEqual(768);
    expect(page.budget.estimatedTokens).toBe(Math.ceil(bytes / 3));
    seen.push(...page.items);
  }
  expect(seen).toEqual(all.items);
  expect(page.revision).toBe(all.revision);
  await expect(packTaskContext(graph, 'field', { offset: 1 })).rejects.toThrow(/revision/);
  await expect(packTaskContext(graph, 'field', { tokens: 255 })).rejects.toThrow(/budget/);
  await expect(packTaskContext(graph, 'field', { limit: 101 })).rejects.toThrow(/limit/);
  await expect(packTaskContext(graph, 'client', { revision: page.revision })).rejects.toThrow(
    /changed/,
  );
  await expect(
    packTaskContext({ ...graph, revision: 'a'.repeat(64) }, 'field', { revision: page.revision }),
  ).rejects.toThrow(/changed/);
});

it('returns a bounded repeatable locator for an oversized warning ahead of tests', async () => {
  const graph = fixture();
  graph.nodes.push({
    id: 'uncertain',
    kind: 'uncertain',
    label: 'é🚲'.repeat(480),
    location: { file: 'test/request.mjs', line: 7, column: 1 },
  });
  const small = await packTaskContext(graph, 'field', { tokens: 256 });
  expect(small).toMatchObject({
    verification: 'full-suite',
    nextOffset: 0,
    omitted: { warnings: 1, tests: 1 },
    items: [],
  });
  expect(Buffer.byteLength(JSON.stringify(small), 'utf8')).toBeLessThanOrEqual(768);
  expect(small.requiredTokens).toBeGreaterThan(256);
  const expanded = await packTaskContext(graph, 'field', {
    offset: small.nextOffset!,
    revision: small.revision,
    tokens: small.requiredTokens!,
  });
  expect(expanded.items[0]?.[0]).toBe('warning');
  expect(String(expanded.items[0]?.[1])).toContain('test/request.mjs:7:1');
  expect(expanded.nextOffset).toBeGreaterThan(0);
  expect(expanded.revision).toBe(small.revision);
});

it('retains disclosure uncertainty and deduplicates repeated decisions', async () => {
  const graph = fixture();
  const decision = {
    id: 'earlier',
    selector: 'field',
    note: 'Keep the stable contract.',
    revision: graph.revision,
  };
  const page = await packTaskContext(graph, 'field', {
    withheld: 2,
    decisions: [decision, decision],
  });
  expect(page).toMatchObject({
    verification: 'full-suite',
    omitted: { withheld: 2 },
  });
  expect(page.items).toContainEqual(['decision', decision.id, decision.note, 0]);
  expect(page.items.map(taskContextItemId).filter((id) => id === 'decision/earlier')).toHaveLength(
    1,
  );
  await expect(
    packTaskContext(graph, 'field', {
      withheld: 3,
      revision: page.revision,
      decisions: [decision, decision],
    }),
  ).rejects.toThrow(/changed/);
});
