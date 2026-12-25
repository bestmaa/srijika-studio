import { implementationLocation } from './backend/binding-symbols.js';
import { configFile } from './backend/database.js';
import { routeId } from './backend/impact-bindings.js';
import { jsonLocations, type jsonSpans } from './backend/impact-locations.js';
import { digest, sourceAt, type ImpactLocation } from './backend/impact.js';
import type { SrijikaProjectFileSystem } from './project-filesystem.js';
import { manifest } from './workspace-markers.js';
import type { GraphInput } from './workspace-graph-inputs.js';
import {
  evidence,
  qualified,
  type GraphBuilder,
  type WorkspaceGraph,
  type WorkspaceGraphEdge,
} from './workspace-graph-model.js';

// Read the saved declaration only. A missing file is not evidence for the runtime default.
async function declaredDriver(fs: SrijikaProjectFileSystem, file: string, hashes: string[]) {
  if (!(await fs.isRegularFile(file))) return;
  const at = await jsonLocations(fs, file, hashes, 4096);
  let value: unknown;
  try {
    value = JSON.parse(at.source);
  } catch {
    return;
  }
  if (
    value &&
    typeof value === 'object' &&
    'version' in value &&
    value.version === 1 &&
    'driver' in value &&
    (value.driver === 'postgres' || value.driver === 'sqlite')
  )
    return {
      id: 'mixed/storage/' + value.driver,
      label: value.driver === 'postgres' ? 'PostgreSQL' : 'SQLite',
      location: at('driver'),
    };
}

export async function storageLinks(
  builder: GraphBuilder,
  fs: SrijikaProjectFileSystem,
  inputs: GraphInput[],
  at: ReturnType<typeof jsonSpans>,
  hashes: string[],
) {
  let remaining = 32 * 1024 * 1024;
  for (const [index, { app, graph, native }] of inputs.entries()) {
    const mappings = app.storageMappings ?? [];
    if (mappings.some((m) => !native?.plan.registration?.actions[m.operation]))
      throw new Error('Map external storage only to registered Rust or Python actions.');
    if (!native) continue;
    const { plan, prefix } = native;
    const driver = await declaredDriver(fs, app.root + '/' + prefix + configFile, hashes);
    const get = (id: string) => qualified(app, id);
    if (driver) builder.node(app, driver.id, 'storage', driver.label, driver.location);
    const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
    const handlers = new Set<string>();
    const language = plan.target === 'rust' ? 'Rust' : 'Python';
    for (const route of plan.routes) {
      if (route.access !== 'managed') continue;
      const [resource, action] = route.operation.split('.');
      const endpoint = route.canonical ? resource + '/contract/' + action : routeId(route);
      const handler = resource + '/handler/' + action;
      const binding = plan.registration?.actions[route.operation];
      const declaration = nodes.get(
        resource + (binding ? '/implementation/' : '/operation/') + action,
      )!;
      const declared = evidence(app, declaration.location);
      builder.edge(
        get(endpoint),
        get(handler),
        'storage',
        binding ? 'Binds a named action' : 'Declares a managed operation',
        declared,
        binding ? 'observed' : 'inferred',
      );
      if (handlers.has(handler)) continue;
      handlers.add(handler);
      let source: ImpactLocation | undefined = declared;
      if (binding) {
        const file = app.root + '/' + prefix + binding.file;
        const text = await fs.readText(file, Math.min(remaining, 256 * 1024));
        remaining -= text.size;
        hashes.push(file + ':' + digest(text.source));
        source = implementationLocation(plan.target, file, text.source, binding.symbol);
      }
      if (!source) {
        builder.node(app, handler, 'uncertain', 'Unresolved ' + language + ' action', declared);
        continue;
      }
      const label = language + ' ' + (binding?.symbol ?? 'managed ' + route.operation);
      builder.node(app, handler, 'handler', label, source);
      if (driver)
        builder.edge(
          get(handler),
          get(driver.id),
          'storage',
          'Configured for managed operations',
          driver.location,
          'inferred',
        );
      let external = false;
      for (const [i, mapping] of mappings.entries()) {
        if (mapping.operation !== route.operation) continue;
        external = true;
        const { provider, databaseRef } = mapping;
        const id = 'mixed/storage/external/' + provider + '/' + databaseRef;
        const path = ['apps', index, 'storageMappings', i];
        builder.node(
          app,
          id,
          'storage',
          'External ' + provider + ' · ' + databaseRef,
          at([...path, 'provider']) ?? sourceAt(manifest),
        );
        builder.edge(
          get(handler),
          get(id),
          'storage',
          'Declared external storage mapping',
          at([...path, 'operation']) ?? sourceAt(manifest),
          'inferred',
        );
      }
      if (!driver && !external)
        builder.unknown(app, get(handler), 'Unresolved storage adapter', declared);
    }
  }
}

// Root ownership, schema membership and shared database names never establish dispatch.
export function storageTrace(
  graph: WorkspaceGraph,
  node: string | undefined,
  direction: 'forward' | 'reverse',
) {
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const start = node && nodes.get(node);
  if (
    !start ||
    !['request', 'route', 'contract', 'handler', 'storage', 'database'].includes(start.kind) ||
    (direction !== 'forward' && direction !== 'reverse')
  )
    throw new Error(
      'Select a qualified request, endpoint, handler, storage adapter or database and a trace direction.',
    );
  const forward = direction === 'forward';
  const adjacency = new Map<string, WorkspaceGraphEdge[]>();
  function link(edge: WorkspaceGraphEdge) {
    const id = forward ? edge.from : edge.to;
    const list = adjacency.get(id) ?? [];
    list.push(edge);
    adjacency.set(id, list);
  }
  // Joining the driver to a registry reference in this view keeps shared schema
  // edges out of the operation trace and avoids widening ordinary field impact.
  const managed = new Map(
    graph.nodes
      .filter((n) => n.kind === 'storage' && !n.id.includes('/external/'))
      .map((n) => [n.app, n.id]),
  );
  for (const edge of graph.edges) {
    if (edge.kind === 'database' && edge.from.endsWith('::mixed/root')) {
      const driver = managed.get(nodes.get(edge.from)!.app);
      if (driver) link({ ...edge, from: driver, kind: 'storage', certainty: 'inferred' });
    } else if (
      edge.kind === 'storage' ||
      (edge.kind === 'endpoint' && edge.certainty !== 'unknown') ||
      (edge.kind === 'unknown' && nodes.get(edge.to)?.kind === 'uncertain')
    )
      link(edge);
  }
  const reached = new Set([start.id]);
  const edges: WorkspaceGraphEdge[] = [];
  let unresolved = false;
  for (const id of reached) {
    const links = adjacency.get(id) ?? [];
    const kind = nodes.get(id)!.kind;
    if (
      !links.length &&
      !(forward ? kind === 'database' || kind === 'storage' : kind === 'request')
    )
      unresolved = true;
    for (const edge of links) {
      edges.push(edge);
      reached.add(forward ? edge.to : edge.from);
    }
  }
  return { nodes: [...reached].map((id) => nodes.get(id)!), edges, unresolved };
}
