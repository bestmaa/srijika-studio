import type { BackendImpactGraph, ImpactEdge, ImpactNode } from '@srijika/developer-engine';

export type Direction = 'upstream' | 'downstream';
export type Location = ImpactNode['location'];

export function sourceLabel(at: Location) {
  return [at.file, at.line, at.column].join(':');
}

// A bound operation is owned by its implementation. Built-in operations
// belong to the resource declaration. Never guess a path from an operation ID.
export function operationOwner(graph: BackendImpactGraph, node: ImpactNode) {
  if (node.kind !== 'operation') return;
  const id = node.id.replace('/operation/', '/implementation/');
  const implementation = graph.nodes.find((n) => n.id === id);
  if (!implementation) return node;
  const symbol = graph.edges.find((e) => e.from === id && e.to.startsWith('symbol/'));
  const edge = symbol ?? graph.edges.find((e) => e.from === id && e.to.startsWith('file/'));
  return graph.nodes.find((n) => n.id === edge?.to) ?? implementation;
}

// Walk all consumers once. The visible trace only covers one page and can
// be filtered to a different app from the test.
export function affectedTests(graph: BackendImpactGraph, id: string) {
  const consumers = new Map<string, string[]>();
  for (const { from, to } of graph.edges) {
    const users = consumers.get(to) ?? [];
    users.push(from);
    consumers.set(to, users);
  }
  const seen = new Set([id]);
  for (const current of seen) {
    for (const next of consumers.get(current) ?? []) seen.add(next);
  }
  const tests = graph.nodes.filter((n) => n.kind === 'test' && n.id !== id && seen.has(n.id));
  const named = new Set(
    tests.filter((n) => n.id.startsWith('test/file/')).map((n) => n.location.file),
  );
  return tests.filter((n) => !n.id.startsWith('file/') || !named.has(n.location.file));
}

export function pathSteps(graph: BackendImpactGraph, path: ImpactEdge[], direction: Direction) {
  const labels = new Map(graph.nodes.map((n) => [n.id, n.label]));
  return path.map((edge, i) => {
    const [from, to] = direction === 'upstream' ? [edge.from, edge.to] : [edge.to, edge.from];
    return {
      label: i + 1 + '. ' + (labels.get(from) ?? from) + ' → ' + (labels.get(to) ?? to),
      description: edge.reason,
      detail: sourceLabel(edge.location),
      location: edge.location,
    };
  });
}
