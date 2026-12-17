import { expect, it } from 'vitest';
import { steps, trace, visibleGraph } from '../src/static-admin/graph-paths.js';

const node = (id: string) => ({ id, label: id, kind: 'operation' });
const edge = (from: string, to: string, reason = from + ' uses ' + to) => ({ from, to, reason });
const graph = visibleGraph({
  nodes: ['note', 'read', 'client', 'screen', 'contract'].map(node),
  edges: [
    edge('screen', 'client'),
    edge('client', 'contract'),
    edge('contract', 'read'),
    edge('client', 'read'),
    edge('read', 'note', 'Returns field'),
    edge('read', 'note', 'Checks input'),
    edge('read', 'note', 'Checks input'),
    edge('screen', 'screen'),
  ],
});

it.each([
  ['downstream', 'note', 'screen', ['note', 'read', 'client', 'screen']],
  ['upstream', 'screen', 'note', ['screen', 'client', 'read', 'note']],
] as const)(
  'traces the shortest %s path, preserving all reasons per hop',
  (direction, id, end, expected) => {
    const hits = trace(graph, id, direction);
    const path = steps(hits.find((h) => h.node.id === end)!);
    expect(path.map((hit) => hit.node.id)).toEqual(expected);
    expect(path.flatMap((hit) => hit.reasons)).toContain('client uses read');
    expect(path.find((h) => h.reasons.length === 2)?.reasons).toEqual([
      'Returns field',
      'Checks input',
    ]);
    expect(hits).toHaveLength(4);
    expect(hits.some((hit) => hit.node.id === 'contract')).toBe(true);
  },
);

it('never infers links across filtered nodes or exposes dangling edge reasons', () => {
  const view = visibleGraph({
    nodes: [node('field'), node('screen')],
    edges: [edge('hidden', 'field'), edge('screen', 'hidden')],
  });
  expect(view.edges).toEqual([]);
  for (const id of ['field', 'screen', 'hidden']) {
    expect(trace(view, id, 'upstream')).toEqual([]);
    expect(trace(view, id, 'downstream')).toEqual([]);
  }
});

it('iterates a long cyclic path without duplicating the origin or losing its last hop', () => {
  const nodes = Array.from({ length: 10000 }, (_, n) => node(String(n)));
  const edges = nodes.map(({ id }, n) => edge(id, String((n + 1) % nodes.length)));
  const hits = trace(visibleGraph({ nodes, edges }), '0', 'upstream');
  expect(hits).toHaveLength(nodes.length - 1);
  expect(hits.at(-1)?.steps).toBe(nodes.length - 1);
  expect(steps(hits.at(-1)!)).toHaveLength(nodes.length);
});
