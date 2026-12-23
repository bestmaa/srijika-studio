import {
  architectureImpact,
  implementationLocation,
  loadBackendImpact,
  queryImpact,
  SrijikaProjectFileSystem,
  type BackendImpactGraph,
  type ImpactNode,
  type WorkspaceTarget,
} from '@srijika/developer-engine';
import { backendScope, scopeFailure, type BackendScope } from './backend-scope.js';

const sensitive =
  /(?:^|\/)(?:\.env(?:\.[^/]*)?|\.git|\.ssh|\.npmrc|\.netrc|credentials(?:\.[^/]*)?|[^/]+\.(?:key|pem|pfx))(?:$|\/)|(?:bearer|basic)\s+\S+|(?:password|token|secret|api[_-]?key|authorization)\s*[:=]\s*\S+|[a-z]+:\/\/|[\r\n\0]/iu;
export function validSelection(value: string) {
  return (
    !!value && !sensitive.test(value) && !/(?:^|[\\/])\.\.(?:[\\/]|$)|[\\]|^[a-z]:/iu.test(value)
  );
}

class InspectionError extends Error {}
export function inspectionFailure(error: unknown) {
  if (error instanceof Error && error.message.startsWith('Increase --tokens'))
    return 'Increase tokens or bytes to fit the next result.';
  if (error instanceof InspectionError) return error.message;
  if (
    error instanceof Error &&
    /^(?:Stale graph revision\.|Increase --bytes to fit|Offset exceeds the number|Ambiguous target\.|Unknown context target\.|Unknown graph node:)/u.test(
      error.message,
    )
  ) {
    if (error.message.startsWith('Stale')) return 'Stale graph revision. Repeat the first page.';
    if (error.message.startsWith('Increase')) return 'Increase bytes to fit the next result.';
    if (error.message.startsWith('Offset')) return 'Offset exceeds the number of results.';
    return 'Choose a valid, unambiguous graph ID or project-relative source.';
  }
  return (
    scopeFailure(error) ??
    'Cannot inspect this backend. Check the selected root, source files and bindings.'
  );
}

function visibleGraph(graph: BackendImpactGraph, prefix: string) {
  const nodes = graph.nodes.filter(
    (n) =>
      [n.id, n.label, n.location.file, n.app ?? ''].every((v) => !sensitive.test(v)) &&
      validSelection(n.location.file),
  );
  const ids = new Set(nodes.map((n) => n.id));
  const edges = graph.edges.filter(
    (e) => ids.has(e.from) && ids.has(e.to) && validSelection(e.location.file),
  );
  const project = <T extends { location: ImpactNode['location'] }>(item: T) =>
    prefix ? { ...item, location: { ...item.location, file: prefix + item.location.file } } : item;
  return {
    revision: graph.revision,
    nodes: nodes.map(project),
    edges: edges.map((e) =>
      project(sensitive.test(e.reason) ? { ...e, reason: 'Declared connection' } : e),
    ),
  };
}

export async function inspectGraph(root: string, target?: WorkspaceTarget) {
  const scope = await backendScope(root, target);
  const architecture = scope.mode === 'architecture-only';
  const snapshot = architecture
    ? await architectureImpact(scope.apiRoot, scope.target)
    : await loadBackendImpact(root, undefined, scope.target, { standalone: scope.standalone });
  if (!architecture && (!('apiRoot' in snapshot) || snapshot.apiRoot !== scope.apiRoot))
    throw new InspectionError('The backend selection changed. Reconnect to the project.');
  const graph = visibleGraph(snapshot.graph, architecture ? scope.prefix : '');
  const backend = { target: scope.target, mode: scope.mode, readOnly: architecture };
  const details = target !== undefined || scope.target !== 'typescript' || scope.mode !== 'managed';
  return { scope, graph, backend, details };
}

async function operationOwner(
  root: string,
  scope: BackendScope,
  graph: BackendImpactGraph,
  id: string,
) {
  const node = graph.nodes.find((n) => n.id === id);
  if (node?.kind !== 'operation')
    throw new InspectionError('Select an operation ID to identify its owner.');
  const implementation = graph.nodes.find(
    (n) => n.id === id.replace('/operation/', '/implementation/'),
  );
  if (!implementation)
    return { node, owner: node, reason: 'Built-in operation declared on this resource' };
  const edge = graph.edges.find((e) => e.from === implementation.id && e.to.startsWith('file/'));
  const file = graph.nodes.find((n) => n.id === edge?.to);
  if (!file || !edge)
    return {
      node,
      owner: implementation,
      reason: 'Binding has no active source. Check the registry.',
    };
  const files = await SrijikaProjectFileSystem.open(root);
  const path = file.location.file;
  const { source } = await files.readText(path, 256 * 1024);
  const at = implementationLocation(scope.target, path, source, implementation.label);
  return {
    node,
    owner: { ...file, ...(at && { location: at }) },
    binding: implementation,
    reason: edge.reason,
  };
}

export interface Inspection {
  node?: string | undefined;
  search?: string | undefined;
  target?: WorkspaceTarget | undefined;
  revision?: string | undefined;
  direction: 'upstream' | 'downstream';
  view: 'graph' | 'owner' | 'tests';
  offset: number;
  limit: number;
  bytes: number;
}
export async function inspectPage(root: string, request: Inspection) {
  const { node, search, target, revision, view, offset, limit, direction, bytes } = request;
  if ((node && !validSelection(node)) || (search && !validSelection(search)) || (node && search))
    throw new InspectionError('Use one graph ID or a safe search term.');
  if (view !== 'graph' && !node) throw new InspectionError('Select a node for this view.');
  if (view === 'tests' && direction !== 'downstream')
    throw new InspectionError('Affected tests are downstream consumers.');
  const { graph, scope, backend, details } = await inspectGraph(root, target);
  if (revision && revision !== graph.revision)
    throw new InspectionError('Stale graph revision. Repeat the first page.');
  const meta = details || view !== 'graph' ? { backend, readOnly: true } : {};
  if (view === 'owner' && node) {
    if (offset) throw new InspectionError('The owner view has one result.');
    return {
      ...meta,
      revision: graph.revision,
      ...(await operationOwner(root, scope, graph, node)),
    };
  }
  const page = queryImpact(graph, node, {
    direction,
    offset,
    limit,
    testsOnly: view === 'tests',
    ...(search && { search }),
  });
  if (offset > page.total) throw new InspectionError('Offset exceeds the number of results.');
  const rows = 'nodes' in page ? page.nodes : page.items;
  const length = rows.length;
  for (let size = length; size > 0 || !length; size--) {
    const nextOffset = offset + size < page.total ? offset + size : null;
    const part =
      'nodes' in page
        ? { ...meta, ...page, nodes: page.nodes.slice(0, size), nextOffset }
        : {
            ...meta,
            ...page,
            items: page.items.slice(0, size),
            tests: page.items
              .slice(0, size)
              .filter((i) => i.node.kind === 'test')
              .map((i) => i.node.id),
            nextOffset,
          };
    if (Buffer.byteLength(JSON.stringify(part)) <= bytes) return part;
    if (!length) break;
  }
  throw new InspectionError('Increase bytes to fit the next result.');
}
