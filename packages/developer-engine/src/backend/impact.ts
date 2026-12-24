import { createHash } from 'node:crypto';
import type { BackendModel, BackendResource, SourceLocation } from './model.js';

export type ImpactKind =
  | 'resource'
  | 'field'
  | 'operation'
  | 'policy'
  | 'grant'
  | 'client'
  | 'filter'
  | 'screen'
  | 'test'
  | 'migration'
  | 'gateway'
  | 'component'
  | 'logic'
  | 'hook'
  | 'shared'
  | 'route'
  | 'request'
  | 'contract'
  | 'uncertain'
  | 'level'
  | 'asset'
  | 'event'
  | 'external';
export interface ImpactLocation {
  start?: number;
  end?: number;
  file: string;
  line: number;
  column: number;
}
export interface ImpactNode {
  id: string;
  kind: ImpactKind;
  label: string;
  location: ImpactLocation;
  app?: string;
  resource?: string;
}
export interface ImpactEdge {
  provenance?: 'observed' | 'reviewed';
  from: string;
  to: string;
  reason: string;
  location: ImpactLocation;
}
export interface ImpactPart {
  nodes: ImpactNode[];
  edges: ImpactEdge[];
}
export interface BackendImpactGraph extends ImpactPart {
  revision: string;
  withheld?: number;
}
export const digest = (data: string) => createHash('sha256').update(data).digest('hex');
export const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
export const sourceAt = (file: string, line = 1, column = 1): ImpactLocation => ({
  file,
  line,
  column,
});

function resourcePart(
  r: BackendResource,
  locations: Record<string, SourceLocation>,
  prefix: string,
): ImpactPart {
  const nodes: ImpactNode[] = [],
    edges: ImpactEdge[] = [];
  function at(key: string) {
    const s = locations[key]!;
    return { ...s, file: prefix + s.file };
  }
  function node(id: string, kind: ImpactKind, label: string, where: ImpactLocation) {
    nodes.push({ id, kind, label, resource: r.id, location: where });
  }
  function edge(from: string, to: string, reason: string, location: ImpactLocation) {
    edges.push({ from, to, reason, location });
  }
  node(r.id, 'resource', r.id, at(r.id));
  const unknown = r.id + '/external';
  node(unknown, 'external', 'Unknown external consumers', at(r.id));
  for (const [field, f] of Object.entries(r.fields)) {
    const key = r.id + '/field/' + field,
      loc = at(key);
    node(key, 'field', field, loc);
    edge(key, r.id, 'Declared by resource', loc);
    if (f.references) {
      const [target, name] = f.references.split('.');
      edge(key, target + '/field/' + name, 'Foreign key references field', loc);
    }
    if (f.filter && r.operations['list']) {
      const filter = r.id + '/filter/' + field;
      node(filter, 'filter', field + ' filter', loc);
      edge(filter, key, 'Accepts values of this field', loc);
      edge(r.id + '/operation/list', filter, 'Accepts this list filter', loc);
    }
  }
  for (const [name, op] of Object.entries(r.operations)) {
    const key = r.id + '/operation/' + name,
      loc = at(key);
    const policy = r.id + '/policy/' + op.policy,
      client = r.id + '/client/' + name;
    node(key, 'operation', name, loc);
    node(policy, 'policy', op.policy, loc);
    node(client, 'client', r.id + '.' + name, loc);
    edge(key, r.id, 'Registered on resource', loc);
    edge(key, policy, 'Requires named policy', loc);
    edge(client, key, 'Calls published operation', loc);
    edge(unknown, client, 'External consumers can import this client', loc);
    for (const [field, f] of Object.entries(r.fields)) {
      if (!f.private && name !== 'delete')
        edge(key, r.id + '/field/' + field, 'May return projected field', loc);
      if (f.writable && ['create', 'update'].includes(name))
        edge(key, r.id + '/field/' + field, 'Validates writable input', loc);
    }
  }
  return { nodes, edges };
}

export class BackendImpactIndex {
  private cache = new Map<string, { key: string; part: ImpactPart }>();
  update(
    model: BackendModel,
    prefix = '',
    extras: ImpactPart = { nodes: [], edges: [] },
    sourceRevision = '',
    observed = false,
  ): BackendImpactGraph {
    const parts: ImpactPart[] = [extras];
    const active = new Set<string>();
    for (const r of model.resources) {
      const loc = Object.fromEntries(
        Object.entries(model.locations).filter(([k]) => k === r.id || k.startsWith(r.id + '/')),
      );
      const key = digest(JSON.stringify([prefix, r, loc]));
      let entry = this.cache.get(r.id);
      if (entry?.key !== key) {
        entry = { key, part: resourcePart(r, loc, prefix) };
        this.cache.set(r.id, entry);
      }
      active.add(r.id);
      parts.push(entry.part);
    }
    for (const id of this.cache.keys()) if (!active.has(id)) this.cache.delete(id);
    const nodes = new Map<string, ImpactNode>(),
      edges = new Map<string, ImpactEdge>();
    for (const part of parts) {
      for (const n of part.nodes) if (!nodes.has(n.id)) nodes.set(n.id, n);
      for (const e of part.edges)
        edges.set(
          JSON.stringify([
            e.from,
            e.to,
            e.reason,
            e.location,
            ...(e.provenance ? [e.provenance] : []),
          ]),
          observed && !e.provenance ? { ...e, provenance: 'observed' } : e,
        );
    }
    for (const e of edges.values())
      if (!nodes.has(e.from) || !nodes.has(e.to))
        throw new Error('Unknown graph endpoint: ' + e.from + ' → ' + e.to);
    const graph = {
      nodes: [...nodes.values()].sort((a, b) => compareText(a.id, b.id)),
      edges: [...edges.entries()].sort(([a], [b]) => compareText(a, b)).map(([, v]) => v),
    };
    return { ...graph, revision: digest(JSON.stringify([graph, model.resources, sourceRevision])) };
  }
}

export function traceImpact(
  graph: BackendImpactGraph,
  id: string,
  direction: 'upstream' | 'downstream',
  options: {
    limit?: number;
    offset?: number;
    revision?: string;
    app?: string;
    testsOnly?: boolean;
  } = {},
) {
  if (options.revision && options.revision !== graph.revision)
    throw new Error('Stale graph revision.');
  const limit = options.limit ?? 30,
    offset = options.offset ?? 0;
  if (
    !['upstream', 'downstream'].includes(direction) ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 100 ||
    !Number.isSafeInteger(offset) ||
    offset < 0
  )
    throw new Error('Invalid impact query.');
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  if (!nodes.has(id) && id.startsWith('file/')) {
    const file = id.slice(5);
    id = graph.nodes.find((n) => n.id.startsWith('file/') && n.location.file === file)?.id ?? id;
  }
  if (!nodes.has(id)) throw new Error('Unknown graph node: ' + id);
  const adjacency = new Map<string, ImpactEdge[]>();
  for (const e of graph.edges) {
    const key = direction === 'upstream' ? e.from : e.to;
    const neighbors = adjacency.get(key) ?? [];
    neighbors.push(e);
    adjacency.set(key, neighbors);
  }
  const seen = new Set([id]),
    queue = [id],
    prev = new Map<string, { parent: string; edge: ImpactEdge }>();
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const current = queue[cursor]!;
    for (const e of adjacency.get(current) ?? []) {
      const next = direction === 'upstream' ? e.to : e.from;
      if (seen.has(next)) continue;
      seen.add(next);
      prev.set(next, { parent: current, edge: e });
      queue.push(next);
    }
  }
  const named = options.testsOnly
    ? new Set(
        graph.nodes
          .filter((n) => n.kind === 'test' && n.id.startsWith('test/file/'))
          .map((n) => n.location.file),
      )
    : undefined;
  const reachable = queue.slice(1).filter((key) => {
    const node = nodes.get(key)!;
    if (options.app && node.app !== options.app) return false;
    return (
      !named ||
      (node.kind === 'test' && (!node.id.startsWith('file/') || !named.has(node.location.file)))
    );
  });
  const items = reachable.slice(offset, offset + limit).map((key) => {
    const path: ImpactEdge[] = [];
    let next = key;
    while (prev.has(next)) {
      const step = prev.get(next)!;
      path.push(step.edge);
      next = step.parent;
    }
    return { node: nodes.get(key)!, path: path.reverse() };
  });
  return {
    revision: graph.revision,
    id,
    direction,
    total: reachable.length,
    nextOffset: offset + items.length < reachable.length ? offset + items.length : null,
    items,
  };
}
