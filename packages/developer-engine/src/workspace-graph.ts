import { storageLinks, storageTrace } from './workspace-graph-storage.js';
import { workspaceDisclosure } from './workspace-disclosure.js';
import { digest, sourceAt, type ImpactLocation } from './backend/impact.js';
import { jsonSpans } from './backend/impact-locations.js';
import { validSelection } from './backend/selection.js';
import { parseMixedWorkspace, validateMixedWorkspace } from './mixed-workspace.js';
import { SrijikaProjectFileSystem } from './project-filesystem.js';
import { manifest, workspaceMarkerKind } from './workspace-markers.js';
import {
  readGraphInput,
  type GraphInput,
  type ScriptObserver,
  type WorkspaceGraphOptions,
} from './workspace-graph-inputs.js';
import { packageLinks, clientLinks, requestLinks } from './workspace-graph-links.js';
import { GraphBuilder, evidence, qualified, type WorkspaceGraph } from './workspace-graph-model.js';

function localLinks(
  builder: GraphBuilder,
  input: GraphInput,
  { resolved, localEndpoints }: ReturnType<typeof requestLinks>,
  at: ImpactLocation,
  declared: boolean,
) {
  const { app, graph, hidden, limited } = input;
  const root = qualified(app, 'mixed/root');
  builder.node(app, 'mixed/root', 'root', app.id, at);
  if (limited && !(declared && (app.kind === 'api' || app.kind === 'service')))
    builder.unknown(app, root, 'Limited cross-root language coverage', at);
  const unknown = new Set<string>();
  for (const node of graph.nodes) {
    if (node.label === 'Unresolved request' && resolved.has(qualified(app, node.id)))
      hidden.add(node.id);
    if (hidden.has(node.id)) continue;
    if (node.kind === 'uncertain' || (node.kind === 'route' && node.label === 'Dynamic route'))
      unknown.add(node.id);
    builder.node(app, node.id, node.kind, node.label, evidence(app, node.location));
  }
  for (const edge of graph.edges) {
    if (hidden.has(edge.from) || hidden.has(edge.to)) continue;
    const uncertain = unknown.has(edge.to) || unknown.has(edge.from);
    const endpoint = localEndpoints.has(edge);
    builder.edge(
      qualified(app, edge.from),
      qualified(app, edge.to),
      uncertain ? 'unknown' : endpoint ? 'endpoint' : 'local',
      edge.reason,
      evidence(app, edge.location),
      uncertain ? 'unknown' : endpoint || edge.provenance === 'reviewed' ? 'inferred' : 'observed',
    );
  }
}

function serviceLinks(
  builder: GraphBuilder,
  inputs: GraphInput[],
  at: ReturnType<typeof jsonSpans>,
) {
  const providers = new Set(inputs.flatMap(({ app }) => app.dependsOn ?? []));
  for (const [index, { app, graph, hidden }] of inputs.entries()) {
    const root = qualified(app, 'mixed/root');
    for (const [i, id] of (app.dependsOn ?? []).entries()) {
      const where = at(['apps', index, 'dependsOn', i]) ?? sourceAt(manifest);
      builder.edge(root, id + '::mixed/root', 'service', 'Declares a workspace dependency', where);
    }
    if (!providers.has(app.id) && !app.dependsOn?.length) continue;
    for (const node of graph.nodes) {
      if (hidden.has(node.id) || node.kind === 'uncertain') continue;
      const id = qualified(app, node.id),
        location = evidence(app, node.location);
      if (providers.has(app.id))
        builder.edge(root, id, 'service', 'Owned by registered dependency', location, 'inferred');
      if (app.dependsOn?.length && node.kind === 'test')
        builder.edge(id, root, 'service', 'Checks declared dependencies', location, 'inferred');
    }
  }
}

function databaseLinks(
  builder: GraphBuilder,
  inputs: GraphInput[],
  at: ReturnType<typeof jsonSpans>,
) {
  for (const [index, { app, graph, hidden }] of inputs.entries()) {
    if (!app.databaseRef) continue;
    const where = at(['apps', index, 'databaseRef']) ?? sourceAt(manifest);
    const database = qualified(app, 'mixed/database');
    builder.node(app, 'mixed/database', 'database', app.databaseRef, where);
    builder.edge(
      qualified(app, 'mixed/root'),
      database,
      'database',
      'Declares database reference',
      where,
    );
    for (const resource of graph.nodes)
      if ((resource.kind === 'resource' || resource.kind === 'field') && !hidden.has(resource.id))
        builder.edge(
          database,
          qualified(app, resource.id),
          'database',
          'Contains resource schema',
          evidence(app, resource.location),
          'inferred',
        );
    for (const { app: other } of inputs)
      if (other !== app && other.databaseRef === app.databaseRef)
        builder.edge(
          database,
          qualified(other, 'mixed/database'),
          'database',
          'Shares database reference',
          where,
        );
  }
}

export async function loadWorkspaceGraph(
  start: string,
  options: WorkspaceGraphOptions = {},
): Promise<WorkspaceGraph> {
  return (await indexWorkspace(start, options)).graph;
}

export async function indexWorkspace(
  start: string,
  options: WorkspaceGraphOptions = {},
  onScript?: ScriptObserver,
) {
  const fs = await SrijikaProjectFileSystem.open(start);
  if ((await workspaceMarkerKind(fs)) !== 'workspace')
    throw new Error('Select a version 3 workspace root.');
  const { source } = await fs.readText(manifest, 256 * 1024);
  const registry = parseMixedWorkspace(source);
  await validateMixedWorkspace(fs, registry);
  const hashes = [digest(source)];
  const inputs: GraphInput[] = [];
  let remaining = 196608;
  for (const app of registry.apps) {
    if (!validSelection(app.root)) throw new Error('Unsafe workspace path.');
    const input = await readGraphInput(fs, app, options, onScript);
    remaining -= input.graph.nodes.length + input.graph.edges.length + input.links.length;
    if (remaining < 0) throw new Error('Workspace graph exceeds the combined index limit.');
    hashes.push(input.graph.revision, input.pkg?.hash ?? '');
    inputs.push(input);
  }
  const builder = new GraphBuilder();
  const at = jsonSpans(manifest, source);
  const requests = requestLinks(builder, inputs);
  // Every root must explicitly opt in, including standalone leaves.
  const declared = registry.apps.every((app) => app.dependsOn !== undefined);
  for (const [index, input] of inputs.entries())
    localLinks(
      builder,
      input,
      requests,
      at(['apps', index, 'root']) ?? sourceAt(manifest),
      declared,
    );
  packageLinks(builder, inputs);
  clientLinks(builder, inputs);
  serviceLinks(builder, inputs, at);
  databaseLinks(builder, inputs, at);
  await storageLinks(builder, fs, inputs, at, hashes);
  if ((await fs.readText(manifest, 256 * 1024)).source !== source)
    throw new Error('Workspace registry changed during indexing.');
  return {
    graph: await workspaceDisclosure(fs.root, builder.finish(registry.apps, hashes)),
    inputs,
  };
}

export function traceWorkspaceGraph(graph: WorkspaceGraph, id: string): string[] {
  if (!graph.nodes.some((n) => n.id === id)) throw new Error('Unknown workspace graph ID.');
  const callers = new Map<string, string[]>();
  for (const { from, to } of graph.edges) {
    const list = callers.get(to) ?? [];
    list.push(from);
    callers.set(to, list);
  }
  const reached = new Set([id]);
  for (const node of reached) for (const caller of callers.get(node) ?? []) reached.add(caller);
  return [...reached];
}

export interface WorkspaceGraphQuery {
  traceStorage?: 'forward' | 'reverse' | undefined;
  node?: string | undefined;
  revision?: string | undefined;
  offset?: number | undefined;
  limit?: number | undefined;
}

export function workspaceGraphPage(graph: WorkspaceGraph, query: WorkspaceGraphQuery = {}) {
  const { node, revision, offset = 0, limit = 50 } = query;
  if ((revision !== undefined && revision !== graph.revision) || (offset !== 0 && !revision))
    throw new Error('Repeat the first workspace graph page for a current revision.');
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 100 ||
    !Number.isSafeInteger(offset) ||
    offset < 0
  )
    throw new Error('Select a nonnegative offset and a limit of 1 to 100.');
  const trace =
    query.traceStorage === undefined ? undefined : storageTrace(graph, node, query.traceStorage);
  const reached =
    node === undefined || trace ? undefined : new Set(traceWorkspaceGraph(graph, node));
  const nodes = reached ? graph.nodes.filter((n) => reached.has(n.id)) : (trace ?? graph).nodes;
  const edges = reached
    ? graph.edges.filter((e) => reached.has(e.from) && reached.has(e.to))
    : (trace ?? graph).edges;
  const total = nodes.length + edges.length;
  if (offset > total) throw new Error('Offset exceeds the workspace graph.');
  const items: (WorkspaceGraph['nodes'][number] | WorkspaceGraph['edges'][number])[] = [];
  let bytes = 0;
  for (let i = offset; i < Math.min(total, offset + limit); i++) {
    const item = i < nodes.length ? nodes[i]! : edges[i - nodes.length]!;
    bytes += Buffer.byteLength(JSON.stringify(item)) + 1;
    if (bytes > 80 * 1024) break;
    items.push(item);
  }
  if (!items.length && offset < total) throw new Error('Workspace graph item too large.');
  const next = offset + items.length;
  return {
    version: graph.version,
    revision: graph.revision,
    requiresFullVerification: graph.requiresFullVerification || !!trace?.unresolved,
    ...(trace && { traceStorage: query.traceStorage, unresolved: trace.unresolved }),
    ...(graph.withheld && { withheld: graph.withheld }),
    nodeCount: nodes.length,
    edgeCount: edges.length,
    offset,
    nextOffset: next < total ? next : null,
    items,
  };
}
