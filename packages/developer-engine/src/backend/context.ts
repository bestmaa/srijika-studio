import {
  sessionPage,
  validateSession,
  type ContextSession,
  type SessionPatch,
} from './context-session.js';
import { disclosurePolicy, discloseGraph } from '../disclosure.js';
import { compareContext, type ContextDelta } from './context-delta.js';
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
  type ImpactPart,
  type ImpactKind,
} from './impact.js';
import { declaredImpact, loadBackendImpact } from './workspace-impact.js';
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
  await cache.finish();
  return { root: fs.root, graph };
}

const taskBudgets = { small: 500, medium: 1500, large: 4000 };
export type ContextBudget = keyof typeof taskBudgets | 'auto';

export interface ContextOptions {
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
  reason: string;
}
interface Hit {
  evidence?: ContextEvidence;
  node: ImpactNode;
  path: string[];
  relation: Relation;
  reason: string;
}
interface Match {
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
) {
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const adjacency = new Map<string, Step[]>();
  function append(from: string, next: string, relation: Relation, reason: string) {
    const steps = adjacency.get(from) ?? [];
    steps.push({ next, relation, reason });
    adjacency.set(from, steps);
  }
  for (const e of graph.edges) {
    append(e.from, e.to, 'uses', e.reason);
    append(e.to, e.from, 'caller', e.reason);
  }
  const found: Hit[] = [],
    seen = new Set([target.id]);
  const queue: Match[] = [{ id: target.id, path: [], relation: 'uses', reason: '' }];
  const expanded = new Set<string>();
  let deeper = false;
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
      if (relation !== 'reuse') queue.push({ id: node.id, path, relation, reason: step.reason });
      if (!seen.has(node.id)) found.push({ node, path, relation, reason: step.reason });
      seen.add(node.id);
    }
  }
  return {
    deeper,
    found: rankContext(graph, target, found, order),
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
  compact?: boolean;
  compactV2?: boolean;
  evidence?: boolean;
  delta?: string;
}

function prepareContext(graph: BackendImpactGraph, selector: string, options: ContextRequest) {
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
  const { found, deeper } = ranked(graph, target, depth, options.rank ?? 'relevance');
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
    depth,
    bytes,
    offset,
    limit,
    target,
    total: found.length,
    deeper,
    candidates: found.slice(offset, offset + limit),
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
    ...(state.withheld && { withheld: state.withheld }),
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

function fits(page: EncodedPage, bytes: number) {
  let size = Buffer.byteLength(JSON.stringify(page));
  if (page.budget) {
    const budget = page.budget;
    // Count metadata too. Each increase in decimal width can add a byte.
    while (budget.estimatedTokens !== Math.ceil(size / budget.bytesPerToken)) {
      budget.estimatedTokens = Math.ceil(size / budget.bytesPerToken);
      size = Buffer.byteLength(JSON.stringify(page));
    }
    if (budget.estimatedTokens > budget.tokens) return false;
  }
  return size <= bytes;
}

function renderContext<T extends EncodedPage>(
  state: Prepared,
  options: ContextRequest,
  encode: (page: ContextPage) => T,
) {
  const items: Hit[] = [];
  const result = () => encode(contextResult(state, options, items));
  for (const hit of state.candidates) {
    items.push(hit);
    if (!fits(result(), state.bytes)) {
      items.pop();
      break;
    }
  }
  const page = result();
  if ((page.nextOffset !== null && !items.length) || !fits(page, state.bytes))
    throw new Error(
      state.tokens === undefined
        ? 'Increase --bytes to fit the next item or select a closer node.'
        : 'Increase --tokens or --bytes to fit the next context result.',
    );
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
  const policy = await disclosurePolicy(root);
  if (!policy.allowsText(selector)) throw new Error('This context selector is withheld.');
  graph = discloseGraph(graph, policy).graph;
  const state = prepareContext(graph, selector, options);
  const render = () =>
    renderContext(state, options, (result) =>
      options.compactV2 && 'compact' in result ? encodeCompactContext(result) : result,
    );
  let page = render();
  if (options.evidence) {
    // Excerpts can only reduce the number of rows that fit.
    await fieldEvidence(root, state.target, state.candidates.slice(0, page.items.length), policy);
    page = render();
  }
  if (session.session !== undefined && options.delta !== undefined)
    throw new Error('Choose a session or an explicit delta receipt.');
  if (options.delta === undefined && session.session === undefined) return page;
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
    'compact' in page ? page.version : 0,
  ];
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

export async function projectContext(root: string, selector: string, options: ContextOptions = {}) {
  const { graph } = discloseGraph(
    (await loadProjectImpact(root)).graph,
    await disclosurePolicy(root),
  );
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
