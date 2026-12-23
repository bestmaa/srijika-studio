import { it, expect } from 'vitest';
import { taskBrief } from '../src/backend/task-brief.js';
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
