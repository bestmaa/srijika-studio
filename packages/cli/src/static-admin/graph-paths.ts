export interface Point {
  id: string;
  label: string;
  kind: string;
  app?: string;
}
interface Edge {
  from: string;
  to: string;
  reason: string;
}
export interface Graph {
  nodes: Point[];
  edges: Edge[];
}
export type Direction = 'upstream' | 'downstream';
export interface Trace {
  node: Point;
  previous?: Trace;
  reasons: string[];
  steps: number;
}

export function visibleGraph({ nodes, edges }: Graph) {
  const index = new Map(nodes.map((n) => [n.id, n]));
  // Never infer a missing node or show its edge, reason or contribution to the count.
  const visible = edges.filter((e) => index.has(e.from) && index.has(e.to));
  return { index, edges: visible };
}

export function trace(
  { index, edges }: ReturnType<typeof visibleGraph>,
  id: string,
  direction: Direction,
) {
  const start = index.get(id);
  if (!start) return [];
  const adjacent = new Map<string, Map<string, Set<string>>>();
  for (const edge of edges) {
    const [source, next] = direction === 'upstream' ? [edge.from, edge.to] : [edge.to, edge.from];
    const links = adjacent.get(source) ?? new Map<string, Set<string>>();
    const reasons = links.get(next) ?? new Set<string>();
    links.set(next, reasons.add(edge.reason));
    adjacent.set(source, links);
  }

  // One shortest path per destination. Store predecessors so long chains stay linear in memory.
  const queue: Trace[] = [{ node: start, reasons: [], steps: 0 }];
  const seen = new Set([id]);
  for (const previous of queue) {
    for (const [next, reasons] of adjacent.get(previous.node.id) ?? []) {
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push({
        node: index.get(next)!,
        previous,
        reasons: [...reasons],
        steps: previous.steps + 1,
      });
    }
  }
  return queue.slice(1);
}

export function steps(end: Trace) {
  const path: Trace[] = [];
  for (let part: Trace | undefined = end; part; part = part.previous) path.push(part);
  return path.reverse();
}
