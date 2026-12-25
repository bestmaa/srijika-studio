import {
  sessionPage,
  validateSession,
  type ContextSession,
  type SessionPatch,
} from './context-session.js';
import { visibleContext } from './context-visibility.js';
import { contextBudgetError, ContextRequestError, fits } from './context-budget.js';
import { contextQuality } from './context-quality.js';
import { compareContext, receiptStatus, type ContextDelta } from './context-delta.js';
import { encodeCompactContext } from './context-compact.js';
import { fieldEvidence, type ContextEvidence } from './context-evidence.js';
import { rankContext, sourceProperties } from './context-ranking.js';
import { posix } from 'node:path';
import { inspectBrowserProject } from '../browser/index.js';
import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { openImpactCache, type ImpactCacheOptions } from './impact-cache.js';
import { sourceImpact, sourceKind } from './context-source.js';
import {
  BackendImpactIndex,
  digest,
  sourceAt,
  type BackendImpactGraph,
  type ImpactNode,
  type ImpactEdge,
  type ImpactPart,
  type ImpactKind,
} from './impact.js';
import { declaredConnection, declaredImpact, loadBackendImpact } from './workspace-impact.js';
import type { BackendModel } from './model.js';
import type { WorkspaceTarget } from './workspace-choice.js';

async function browserImpact(root: string, part: ImpactPart, hashes: string[]) {
  const report = await inspectBrowserProject(root);
  hashes.push(report.revision);
  const files = new Map<string, ImpactNode>();
  function node(name: string, file: string, line: number) {
    const remote = /^(?:request:)?(?:[a-z][a-z0-9+.-]*:\/\/|\/\/|data:|blob:)/i.test(name);
    const virtual = remote || /^(?:npm|request|level|event):/.test(name);
    const id = remote
      ? 'external/' + digest(name).slice(0, 16)
      : virtual
        ? name.split(/[?#]/)[0]!
        : 'file/' + name;
    if (files.has(id)) return id;
    const kind: ImpactKind = !virtual
      ? /\.[mc]?[jt]sx?$/.test(name)
        ? sourceKind(name)
        : 'asset'
      : name.startsWith('level:')
        ? 'level'
        : name.startsWith('event:')
          ? 'event'
          : name.startsWith('request:')
            ? 'request'
            : 'external';
    files.set(id, {
      id,
      kind,
      label: virtual ? id : posix.basename(name),
      location: virtual ? sourceAt(file, line) : sourceAt(name),
    });
    return id;
  }
  for (const file of Object.keys(report.imports)) node(file, file, 1);
  for (const { from, to, kind, line } of report.edges) {
    const file = from.startsWith('level:') ? 'public/levels.json' : from;
    part.edges.push({
      from: node(from, file, line),
      to: node(to, file, line),
      reason: 'Browser ' + kind,
      location: sourceAt(file, line),
    });
  }
  part.nodes.push(...files.values());
}

export async function loadProjectImpact(
  start: string,
  index = new BackendImpactIndex(),
  options: ImpactCacheOptions & { sourcePackage?: boolean } = {},
) {
  const started = performance.now();
  const fs = await SrijikaProjectFileSystem.open(start);
  const browser = await fs.isRegularFile('srijika.browser.json');
  const react = await fs.isRegularFile('srijika.config.json');
  if (options.sourcePackage && (browser || react || !(await fs.isRegularFile('package.json'))))
    throw new Error('File context for a shared package requires a JavaScript package root.');
  if (!browser && !react && !options.sourcePackage) {
    const { root, graph } = await loadBackendImpact(start, index, undefined, options);
    return { root, graph };
  }
  const cache = await openImpactCache(fs.root, options, started);
  const part: ImpactPart = { nodes: [], edges: [] };
  const model: BackendModel = { version: 1, resources: [], locations: {}, dependencies: [] };
  const hashes: string[] = [];
  if (browser) await browserImpact(fs.root, part, hashes);
  else {
    const config = options.sourcePackage ? 'package.json' : 'srijika.config.json';
    hashes.push(
      digest((await fs.readText(config, options.sourcePackage ? 256 * 1024 : 65536)).source),
    );
    await sourceImpact(fs, cache, model, [], part, hashes, true);
  }
  await declaredImpact(fs, part, hashes);
  const graph = index.update(model, '', part, digest(hashes.sort().join('\n')));
  cache.finish();
  return { root: fs.root, graph };
}

export { ContextRequestError };

const taskBudgets = { small: 500, medium: 1500, large: 4000 };
export type ContextBudget = keyof typeof taskBudgets | 'auto';

export interface ContextOptions {
  quality?: boolean;
  budget?: ContextBudget;
  backend?: {
    target: WorkspaceTarget;
    mode: 'managed' | 'hybrid' | 'architecture-only';
    readOnly: boolean;
  };
  tokens?: number;
  rank?: 'distance' | 'relevance';
  depth?: number;
  bytes?: number;
  offset?: number;
  limit?: number;
  revision?: string;
}

function selectNode(graph: BackendImpactGraph, selector: string) {
  if (!selector || selector.length > 1024)
    throw new Error('Provide one resource, route, file or graph ID.');
  const id = selector.replaceAll('\\', '/');
  const direct = graph.nodes.find((n) => n.id === id);
  if (direct) return direct;
  const matches = graph.nodes.filter((n) => {
    if (id.startsWith('resource:')) return n.kind === 'resource' && n.id === id.slice(9);
    if (id.startsWith('route:') || id.startsWith('/')) {
      const route = id.replace(/^route:/, '');
      return (
        (n.kind === 'route' || n.kind === 'contract') &&
        (n.label === route || n.label.endsWith(' ' + route))
      );
    }
    if (!n.id.startsWith('file/')) return false;
    const file = id.replace(/^file:/, '').replace(/^\.\//, '');
    return n.location.file === file || n.location.file.endsWith('/' + file);
  });
  if (!matches.length)
    throw new Error(
      'Unknown context target. Use a graph ID, resource:name, file:path or route:METHOD /path.',
    );
  if (matches.length > 1)
    throw new Error(
      'Ambiguous target. Select a graph ID from ' +
        matches
          .slice(0, 5)
          .map((m) => m.id)
          .join(', '),
    );
  return matches[0]!;
}

type Relation = 'uses' | 'caller' | 'reuse';
interface Step {
  next: string;
  relation: Relation;
  edge: ImpactEdge;
}
interface Hit {
  evidence?: ContextEvidence;
  node: ImpactNode;
  path: string[];
  relation: Relation;
  reason: string;
}
interface Match {
  trace?: ImpactEdge[];
  id: string;
  path: string[];
  relation: Relation;
  reason: string;
}
export function ownerOf(node: ImpactNode) {
  const file = node.location.file;
  return (
    file.match(/^.*?(?:features|shared)\/[^/]+(?:\/(?:operations|slots|parts)\/[^/]+)*/)?.[0] ??
    node.resource ??
    node.app ??
    posix.dirname(file)
  );
}

function ranked(
  graph: BackendImpactGraph,
  target: ImpactNode,
  depth: number,
  order: 'distance' | 'relevance',
  expand?: string,
) {
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const adjacency = new Map<string, Step[]>();
  function append(from: string, next: string, relation: Relation, edge: ImpactEdge) {
    const steps = adjacency.get(from) ?? [];
    steps.push({ next, relation, edge });
    adjacency.set(from, steps);
  }
  for (const e of graph.edges) {
    append(e.from, e.to, 'uses', e);
    append(e.to, e.from, 'caller', e);
  }
  const found: Hit[] = [],
    seen = new Set([target.id]);
  const queue: Match[] = [{ id: target.id, path: [], relation: 'uses', reason: '' }];
  const expanded = new Set<string>();
  let deeper = false;
  let selected: ImpactEdge[] | undefined;
  for (let i = 0; i < queue.length; i++) {
    const current = queue[i]!;
    for (const step of adjacency.get(current.id) ?? []) {
      if (step.next === target.id) continue;
      let relation = step.relation;
      const node = nodes.get(step.next)!;
      if (current.path.length && current.relation !== relation) {
        if (current.relation !== 'caller' || node.kind !== 'shared') continue;
        relation = 'reuse';
      }
      const key = relation + ':' + node.id;
      if (expanded.has(key)) continue;
      if (current.path.length >= depth) {
        if (!seen.has(node.id)) deeper = true;
        continue;
      }
      expanded.add(key);
      const path = [...current.path, node.id];
      const { reason } = step.edge;
      const trace = expand ? [...(current.trace ?? []), step.edge] : undefined;
      if (relation !== 'reuse')
        queue.push({ id: node.id, path, relation, reason, ...(trace && { trace }) });
      if (!seen.has(node.id)) {
        found.push({ node, path, relation, reason });
        if (node.id === expand) selected = trace;
      }
      seen.add(node.id);
    }
  }
  return {
    deeper,
    found: rankContext(graph, target, found, order),
    selected,
  };
}

export function focusImpact(
  graph: BackendImpactGraph,
  selector: string,
  options: ContextOptions = {},
) {
  const page = focusView(graph, selector, { ...options, compact: false });
  if ('compact' in page) throw new Error('Expected detailed context.');
  return page;
}

function sourceRef({ id, kind, location: { file, line, column } }: ImpactNode) {
  return { id, kind, file, line, column };
}

export interface ContextRequest extends ContextOptions {
  /** The source adapter filtered entries before applying project disclosure. */
  restricted?: boolean;
  compact?: boolean;
  compactV2?: boolean;
  evidence?: boolean;
  delta?: string;
}

function prepareContext(
  graph: BackendImpactGraph,
  selector: string,
  options: ContextRequest,
  expand?: string,
) {
  const { tokens, budget } = options;
  if (budget !== undefined && budget !== 'auto' && !Object.hasOwn(taskBudgets, budget))
    throw new Error('Use --budget small, medium, large or auto.');
  if (tokens !== undefined && (!Number.isSafeInteger(tokens) || tokens < 1 || tokens > 98304))
    throw new Error('Use --tokens 1–98304.');
  const { depth = 8, bytes = 16384, offset = 0, limit = 40, revision } = options;
  if (revision !== undefined && revision !== graph.revision)
    throw new Error('Stale graph revision. Repeat the first page.');
  if (
    ![depth, bytes, offset, limit].every(Number.isSafeInteger) ||
    depth < 1 ||
    depth > 16 ||
    bytes < 1024 ||
    bytes > 98304 ||
    offset < 0 ||
    limit < 1 ||
    limit > 100
  )
    throw new Error('Use depth 1–16, bytes 1024–98304, nonnegative offset and limit 1–100.');
  const target = selectNode(graph, selector);
  const { found, deeper, selected } = ranked(
    graph,
    target,
    depth,
    options.rank ?? 'relevance',
    expand,
  );
  if (offset > found.length) throw new Error('Offset exceeds the number of matches.');
  const size =
    budget === 'auto'
      ? found.length <= 5
        ? 'small'
        : found.length <= 20
          ? 'medium'
          : 'large'
      : budget;
  return {
    revision: graph.revision,
    withheld: graph.withheld,
    quality: options.quality
      ? contextQuality(graph, target, found, depth, deeper, offset, limit, options.restricted)
      : undefined,
    receipt: undefined as Awaited<ReturnType<typeof receiptStatus>> | undefined,
    selected,
    candidates: expand ? found : found.slice(offset, offset + limit),
    depth,
    bytes,
    offset,
    limit,
    target,
    total: found.length,
    deeper,
    tokens: tokens ?? (size && taskBudgets[size]),
    size,
  };
}

type Prepared = ReturnType<typeof prepareContext>;

function contextResult(state: Prepared, options: ContextRequest, items: Hit[]) {
  const { revision, depth, offset, total, deeper, target, tokens, size } = state;
  const delta: ContextDelta | undefined =
    options.delta === undefined ? undefined : { status: 'fresh', receipt: '0'.repeat(64) };
  const next = offset + items.length;
  const nextOffset = next < total ? next : null;
  const common = {
    version: 1 as const,
    revision,
    ...(state.withheld && !state.quality && { withheld: state.withheld }),
    ...(state.quality && { quality: state.quality(items, !!options.evidence, state.receipt) }),
    ...(delta && { delta }),
    ...(options.backend && { backend: options.backend }),
    owner: ownerOf(target),
    depth,
    total,
    offset,
    nextOffset,
    truncated: deeper || nextOffset !== null,
    depthLimited: deeper,
    tests: items.filter((item) => item.node.kind === 'test').map((item) => item.node.id),
    ...(tokens !== undefined && {
      budget: { tokens, ...(size && { size }), bytesPerToken: 3 as const, estimatedTokens: 0 },
    }),
  };
  if (options.compact || options.compactV2)
    return {
      ...common,
      compact: true as const,
      target: sourceRef(target),
      items: items.map(({ node, path, relation, reason, evidence }) => ({
        ...sourceRef(node),
        relation,
        distance: path.length,
        ...(evidence && { evidence }),
        ...(reason.includes('(inferred)') && { inferred: true as const }),
      })),
    };
  return {
    ...common,
    target,
    followUp:
      nextOffset !== null
        ? 'Repeat with --offset ' + nextOffset + ' --revision ' + revision
        : deeper
          ? 'Select an item ID as the next context target.'
          : null,
    items: items.map((hit) => ({ ...hit, owner: ownerOf(hit.node) })),
    documentation: 'https://srijika.com/docs/context/',
  };
}
export type ContextPage = ReturnType<typeof contextResult>;
type EncodedPage = ContextPage | ReturnType<typeof encodeCompactContext>;

function renderContext<T extends EncodedPage>(
  state: Prepared,
  options: ContextRequest,
  encode: (page: ContextPage) => T,
  preview = false,
) {
  const items: Hit[] = [];
  const format = preview ? { ...options, evidence: false } : options;
  const result = () => encode(contextResult(state, format, items));
  for (const hit of state.candidates) {
    items.push(hit);
    const candidate = result();
    if (!fits(candidate, state.bytes)) {
      if (items.length === 1 && !preview) throw contextBudgetError(candidate, state.bytes);
      items.pop();
      break;
    }
  }
  const page = result();
  if (!preview && !fits(page, state.bytes)) throw contextBudgetError(page, state.bytes);
  return page;
}

export function focusView(
  graph: BackendImpactGraph,
  selector: string,
  options: ContextOptions & { compact?: boolean } = {},
) {
  return renderContext(prepareContext(graph, selector, options), options, (page) => page);
}

function changedRows<T extends EncodedPage>(page: T, delta: ContextDelta): T {
  return {
    ...page,
    delta,
    items: page.items.filter((_, i) => delta.order?.[i] === null),
  };
}

export function readContextPage(
  root: string,
  graph: BackendImpactGraph,
  selector: string,
  options: ContextRequest,
  session: ContextSession,
): Promise<EncodedPage | SessionPatch<EncodedPage>>;
export function readContextPage(
  root: string,
  graph: BackendImpactGraph,
  selector: string,
  options?: ContextRequest,
): Promise<EncodedPage>;
export async function readContextPage(
  root: string,
  graph: BackendImpactGraph,
  selector: string,
  options: ContextRequest = {},
  session: ContextSession = {},
) {
  validateSession(session);
  const visible = await visibleContext(root, graph);
  const policy = visible.policy;
  if (!policy.allowsText(selector)) throw new Error('This context selector is withheld.');
  graph = visible.graph;
  const state = prepareContext(
    graph,
    selector,
    visible.restricted ? { ...options, restricted: true } : options,
  );
  const request = [
    selector,
    state.target.id,
    options.backend,
    options.rank ?? 'relevance',
    state.depth,
    state.limit,
    state.offset,
    state.bytes,
    options.tokens,
    options.budget,
    !!options.evidence,
    ...(policy.revision ? [policy.revision] : []),
    options.compactV2 ? 2 : options.compact ? 1 : 0,
    ...(options.quality ? ['quality'] : []),
  ];
  if (state.quality && options.delta !== undefined && options.delta !== 'new')
    state.receipt = await receiptStatus(root, options.delta, request, graph.revision);
  const render = (preview = false) =>
    renderContext(
      state,
      options,
      (result) =>
        options.compactV2 && 'compact' in result ? encodeCompactContext(result) : result,
      preview,
    );
  if (options.evidence) {
    // Even when the first bare row fails, measure its requested evidence for the retry.
    const rows = Math.max(1, render(true).items.length);
    await fieldEvidence(root, state.target, state.candidates.slice(0, rows), policy);
  }
  const page = render();
  if (session.session !== undefined && options.delta !== undefined)
    throw new Error('Choose a session or an explicit delta receipt.');
  if (options.delta === undefined && session.session === undefined) return page;
  if (options.delta === undefined) return sessionPage(root, session, ['context', ...request], page);
  const metadata = [
    page.target,
    sourceProperties(state.target)?.hash,
    page.owner,
    page.total,
    page.depthLimited,
    page.nextOffset,
    page.tests,
  ];
  const rows = page.items.map((row, i) => {
    const { node } = state.candidates[i]!;
    return { id: node.id, value: [row, sourceProperties(node)?.hash] };
  });
  const delta = await compareContext(root, options.delta, request, graph.revision, metadata, rows);
  if (delta.status !== 'fresh') {
    const changes = changedRows(page, delta);
    if (fits(changes, state.bytes)) return changes;
  }
  page.delta = { status: 'fresh', receipt: delta.receipt };
  fits(page, state.bytes);
  return page;
}

export async function readContextPath(
  root: string,
  graph: BackendImpactGraph,
  selector: string,
  expand: string,
  options: ContextRequest,
  session: ContextSession = {},
) {
  return (await resolveContextPath(root, graph, selector, expand, options, session)).path;
}

export async function resolveContextPath(
  root: string,
  graph: BackendImpactGraph,
  selector: string,
  expand: string,
  options: ContextRequest,
  session: ContextSession = {},
) {
  if (!options.revision || !/^[a-f0-9]{64}$/.test(options.revision))
    throw new ContextRequestError('Use the original revision to expand a context item.');
  if (
    options.delta !== undefined ||
    session.session !== undefined ||
    session.ack !== undefined ||
    options.quality
  )
    throw new ContextRequestError('Expand one item without delta, session, ack or quality.');
  const { graph: visible, policy, restricted } = await visibleContext(root, graph);
  if (visible.revision !== options.revision)
    throw new ContextRequestError(
      'Stale graph revision. Repeat the first page and select an accessible item.',
    );
  const unavailable = 'Select an accessible item ID from the original context.';
  if (!expand || expand.length > 1024 || !policy.allowsText(expand) || !policy.allowsText(selector))
    throw new ContextRequestError(unavailable);
  const { selected, candidates, target, revision, tokens, size, bytes } = prepareContext(
    visible,
    selector,
    options,
    expand,
  );
  const matches = new Map(candidates.map((hit) => [hit.node.id, hit]));
  const item = matches.get(expand);
  if (!item || !selected) throw new ContextRequestError(unavailable);
  const path = item.path.map((id) => matches.get(id)!);
  if (options.evidence) await fieldEvidence(root, target, path, policy);
  const result = {
    version: 1 as const,
    revision,
    ...(options.backend && { backend: options.backend }),
    origin: target.id,
    target: item.node.id,
    relation: item.relation,
    hops: selected.map((edge, index) => {
      const hit = path[index]!;
      // An intermediate node may also have a shorter path of its own.
      const same = hit.path.length === index + 1 && hit.path.every((id, i) => id === item.path[i]);
      const reason = same ? hit.reason : edge.reason;
      const inferred = reason !== edge.reason || edge.reason === 'Matches local route';
      const relation: Relation =
        index === selected.length - 1
          ? item.relation
          : edge.from === hit.node.id
            ? 'caller'
            : 'uses';
      return {
        id: hit.node.id,
        relation,
        reason,
        status: inferred
          ? ('inferred' as const)
          : declaredConnection(edge)
            ? ('declared' as const)
            : ('observed' as const),
        location: edge.location,
        ...(hit.evidence && { evidence: hit.evidence }),
      };
    }),
    ...(tokens !== undefined && {
      budget: { tokens, ...(size && { size }), bytesPerToken: 3 as const, estimatedTokens: 0 },
    }),
  };
  if (!fits(result, bytes)) throw contextBudgetError(result, bytes);
  return { path: result, graph: visible, restricted };
}

export async function projectContext(root: string, selector: string, options: ContextOptions = {}) {
  const { graph } = await visibleContext(root, (await loadProjectImpact(root)).graph);
  return focusImpact(graph, selector, options);
}

function escapeLabel(text: string) {
  return text.replace(/[^a-zA-Z0-9_ ./:-]/gu, (c) => '#' + c.codePointAt(0) + ';');
}

export function impactMarkdown(graph: BackendImpactGraph) {
  const ids = new Map(graph.nodes.map((n, i) => [n.id, 'n' + i]));
  const lines = [
    '# Project dependencies',
    '',
    'Revision ' + graph.revision,
    ...(graph.withheld ? ['Withheld entries ' + graph.withheld + '. Run full verification.'] : []),
    '',
    'Each arrow points to a dependency.',
    '',
    '~~~mermaid',
    'flowchart LR',
  ];
  for (const n of graph.nodes)
    lines.push(
      '  ' +
        ids.get(n.id) +
        '["' +
        escapeLabel(n.id + ' · ' + n.location.file + ':' + n.location.line) +
        '"]',
    );
  for (const e of graph.edges)
    lines.push('  ' + ids.get(e.from) + ' -->|"' + escapeLabel(e.reason) + '"| ' + ids.get(e.to));
  return [...lines, '~~~'].join('\n');
}

export function contextText(page: ReturnType<typeof focusImpact>) {
  const print = (node: ImpactNode) =>
    node.id +
    ' (' +
    node.location.file +
    ':' +
    node.location.line +
    ':' +
    node.location.column +
    ')';
  return [
    print(page.target),
    ...page.items.map(
      (hit) =>
        '  ' + hit.relation + ' ' + hit.path.length + ' ' + print(hit.node) + ' — ' + hit.reason,
    ),
    ...(page.truncated ? ['Truncated. ' + page.followUp] : []),
  ].join('\n');
}

export function taskMatches(graph: BackendImpactGraph, selector: string) {
  const target = selectNode(graph, selector);
  return { target, ...ranked(graph, target, 8, 'relevance') };
}
