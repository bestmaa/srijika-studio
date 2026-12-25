import { ContextRequestError } from './context-budget.js';
import type { readContextPath } from './context.js';
import {
  compareText,
  type BackendImpactGraph,
  type ImpactEdge,
  type ImpactKind,
} from './impact.js';
import { declaredConnection } from './workspace-impact.js';

type Direction = 'upstream' | 'downstream';
interface Connection {
  id: string;
  kind: ImpactKind;
  direction: Direction;
  distance: number;
  via: string;
  status: 'observed' | 'declared' | 'inferred' | 'unresolved';
  reason: string;
  location: { file: string; line: number; column: number };
}

const edgeLimit = 4096;
const pageBytes = 64 * 1024;

function order(a: ImpactEdge, b: ImpactEdge) {
  return (
    compareText(a.from, b.from) ||
    compareText(a.to, b.to) ||
    compareText(a.location.file, b.location.file) ||
    a.location.line - b.location.line ||
    a.location.column - b.location.column ||
    compareText(a.reason, b.reason) ||
    Number(declaredConnection(a)) - Number(declaredConnection(b))
  );
}

// The caller reauthorizes the selection and supplies the disclosed graph for this revision.
export function layerDeep(
  graph: BackendImpactGraph,
  path: Awaited<ReturnType<typeof readContextPath>>,
  options: { depth?: number; limit?: number; offset?: number } = {},
) {
  if (!path.revision || path.revision !== graph.revision)
    throw new ContextRequestError('Stale graph revision. Repeat the first page.');
  const { depth = 2, limit = 10, offset = 0 } = options;
  if (
    ![depth, limit, offset].every(Number.isSafeInteger) ||
    depth < 1 ||
    depth > 4 ||
    limit < 1 ||
    limit > 40 ||
    offset < 0
  )
    throw new ContextRequestError(
      'Use depth 1–4, limit 1–40 and a nonnegative offset for dependencies.',
    );

  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  if (!nodes.has(path.target)) throw new ContextRequestError('Select a visible context item.');
  const prior = new Map<string, Set<string>>();
  let previous = path.origin;
  for (const hop of path.hops) {
    const from = hop.relation === 'caller' ? hop.id : previous;
    const targets = prior.get(from) ?? new Set<string>();
    targets.add(hop.relation === 'caller' ? previous : hop.id);
    prior.set(from, targets);
    previous = hop.id;
  }

  const connections: Connection[] = [];
  let depthLimited = false;
  let traversalLimited = false;
  function walk(direction: Direction) {
    const upstream = direction === 'upstream';
    const adjacent = new Map<string, ImpactEdge[]>();
    for (const edge of graph.edges) {
      if (!nodes.has(edge.from) || !nodes.has(edge.to)) continue;
      const from = upstream ? edge.from : edge.to;
      const edges = adjacent.get(from) ?? [];
      edges.push(edge);
      adjacent.set(from, edges);
    }
    const queue = [{ id: path.target, distance: 0 }];
    const seen = new Set([path.target]);
    let examined = 0;
    for (const current of queue) {
      for (const edge of adjacent.get(current.id)?.sort(order) ?? []) {
        if (++examined > edgeLimit) {
          traversalLimited = true;
          return;
        }
        const id = upstream ? edge.to : edge.from;
        if (seen.has(id)) continue;
        if (current.distance === depth) {
          depthLimited = true;
          continue;
        }
        seen.add(id);
        const distance = current.distance + 1;
        queue.push({ id, distance });
        // Continue through the original path to discover branches without replaying its hops.
        if (prior.get(edge.from)?.has(edge.to)) continue;
        const { kind, label } = nodes.get(id)!;
        const uncertain = kind === 'uncertain' || (kind === 'route' && label === 'Dynamic route');
        const { file, line, column } = edge.location;
        connections.push({
          id,
          kind,
          direction,
          distance,
          via: current.id,
          status: uncertain
            ? 'unresolved'
            : edge.reason === 'Matches local route'
              ? 'inferred'
              : declaredConnection(edge)
                ? 'declared'
                : 'observed',
          reason: uncertain ? label : edge.reason,
          location: { file, line, column },
        });
      }
    }
  }
  walk('upstream');
  walk('downstream');
  connections.sort(
    (a, b) =>
      a.distance - b.distance ||
      (a.direction === b.direction ? compareText(a.id, b.id) : a.direction === 'upstream' ? -1 : 1),
  );
  const total = connections.length;
  if (offset > total) throw new ContextRequestError('Offset exceeds the dependency results.');
  const items: Connection[] = [];
  let bytes = 1; // Opening bracket. Each row also pays for a comma or the closing bracket.
  for (const row of connections.slice(offset, offset + limit)) {
    bytes += Buffer.byteLength(JSON.stringify(row)) + 1;
    if (bytes > pageBytes) {
      if (!items.length) throw new ContextRequestError('Dependency exceeds the 64 KiB page limit.');
      break;
    }
    items.push(row);
  }
  const next = offset + items.length;
  return {
    depth,
    offset,
    total,
    nextOffset: next < total ? next : null,
    truncated: next < total || depthLimited || traversalLimited,
    depthLimited,
    traversalLimited,
    restricted: !!graph.withheld,
    unresolved: connections.filter((item) => item.status === 'unresolved').length,
    items,
  };
}
