import {
  sessionPage,
  validateSession,
  type ContextSession,
  type SessionPatch,
} from './context-session.js';
import { discloseGraph, disclosurePolicy } from '../disclosure.js';
import {
  decodeCompactFact,
  encodeCompactFact,
  encodeCompactRef,
  type CompactContextFact,
} from './context-compact.js';
import { fieldEvidence, type ContextEvidence } from './context-evidence.js';
import { sourceProperties } from './context-ranking.js';
import { ownerOf, taskMatches } from './context.js';
import { digest, type BackendImpactGraph, type ImpactNode } from './impact.js';
import {
  taskBrief,
  taskSourceReference,
  taskVerification,
  type TaskBriefOptions,
} from './task-brief.js';

export type TaskContextItem =
  | CompactContextFact
  | [kind: 'warning', message: string]
  | [kind: 'test', file: string]
  | [kind: 'decision', id: string, note: string, stale: 0 | 1]
  | [kind: 'excerpt', id: string, evidence: ContextEvidence];

interface TaskContextOptions extends TaskBriefOptions {
  limit?: number;
  evidence?: boolean;
  withheld?: number;
  scope?: string;
}

export interface TaskProfileOptions extends TaskBriefOptions {
  profile?: 'auto';
  limit?: number;
  evidence?: boolean;
}

interface EvidenceItem {
  node: ImpactNode;
  evidence?: ContextEvidence;
}
type EvidenceReader = (target: ImpactNode, items: EvidenceItem[]) => Promise<void>;

type ItemKind = 'fact' | 'warning' | 'test' | 'decision' | 'excerpt';
const bytesPerToken = 3;
const maxTokens = 16384;

function kindOf(row: TaskContextItem): ItemKind {
  return row.length === 8 ? 'fact' : row[0];
}

export function taskContextItemId(row: TaskContextItem): string {
  if (row.length === 8) return 'fact/' + decodeCompactFact(row).id;
  if (row[0] === 'warning') return 'warning/' + digest(row[1]);
  return row[0] + '/' + row[1];
}

function counts(items: readonly TaskContextItem[]) {
  const total = { fact: 0, warning: 0, test: 0, decision: 0, excerpt: 0 };
  for (const item of items) total[kindOf(item)] += 1;
  return total;
}

function estimate(page: { budget: { estimatedTokens: number } }) {
  for (;;) {
    const tokens = Math.ceil(Buffer.byteLength(JSON.stringify(page), 'utf8') / bytesPerToken);
    if (page.budget.estimatedTokens === tokens) return tokens;
    page.budget.estimatedTokens = tokens;
  }
}

export async function packTaskContext(
  graph: BackendImpactGraph,
  selector: string,
  options: TaskContextOptions = {},
  readEvidence?: EvidenceReader,
) {
  const { offset = 0, limit = 100, withheld = 0 } = options;
  if (!Number.isSafeInteger(offset) || offset < 0 || (offset > 0 && !options.revision))
    throw new Error('Use a nonnegative offset and supply the first revision for later pages.');
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
    throw new Error('Use a task limit between 1 and 100.');
  const requestedTokens = options.tokens;
  if (
    requestedTokens !== undefined &&
    (!Number.isSafeInteger(requestedTokens) || requestedTokens < 256 || requestedTokens > maxTokens)
  )
    throw new Error('Use a task budget between 256 and 16384 tokens.');
  const { target, found, deeper } = taskMatches(graph, selector);
  const decisions = (options.decisions ?? []).filter((row) => row.selector === target.id);
  const filtered = !!options.filtered || withheld > 0;
  const revision = digest(
    JSON.stringify([
      'task-auto-v2',
      options.scope ?? '',
      graph.revision,
      target.id,
      !!options.evidence,
      filtered,
      withheld,
      decisions,
    ]),
  );
  if (options.revision !== undefined && options.revision !== revision)
    throw new Error('Task changed. Repeat the first page.');

  const plan = taskVerification(graph, target.id, filtered);
  const entries: TaskContextItem[] = [
    ...plan.warnings.map((message): TaskContextItem => ['warning', message]),
    ...plan.tests.map(({ file }): TaskContextItem => ['test', file]),
    ...decisions.map(({ id, note, revision: at, stale }): TaskContextItem => [
      'decision',
      id,
      note,
      at === graph.revision && (stale === undefined || stale === false) ? 0 : 1,
    ]),
  ];
  for (const { node, relation, path, reason } of found) {
    if (node.kind === 'test') continue;
    entries.push(
      encodeCompactFact({
        ...taskSourceReference(node),
        relation,
        distance: path.length,
        ...(reason.includes('(inferred)') && { inferred: true as const }),
      }),
    );
  }

  if (options.evidence) {
    if (!readEvidence) throw new Error('A scoped source reader is required for task evidence.');
    if (target.kind !== 'field') throw new Error('Use --evidence with a field ID.');
    const key = digest(target.label);
    const candidates: EvidenceItem[] = found
      .filter(({ node }) => sourceProperties(node)?.positions.has(key))
      .slice(0, 8)
      .map(({ node }) => ({ node }));
    await readEvidence(target, candidates);
    for (const { node, evidence } of candidates)
      if (evidence) entries.push(['excerpt', node.id, evidence]);
  }

  const seen = new Set<string>();
  const rows = entries.filter((entry) => {
    const id = taskContextItemId(entry);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  const tokens = requestedTokens ?? (rows.length <= 5 ? 500 : rows.length <= 20 ? 1500 : 4000);
  if (offset > rows.length) throw new Error('Offset exceeds task results.');
  const totals = counts(rows);
  const reference = encodeCompactRef(taskSourceReference(target));

  function page(items: TaskContextItem[], requiredTokens?: number) {
    const included = counts(items);
    const next = offset + items.length;
    const verification =
      plan.mode === 'fallback'
        ? 'full-suite'
        : included.test === totals.test
          ? 'selected'
          : 'continue';
    return {
      version: 2 as const,
      compact: true as const,
      profile: 'auto' as const,
      revision,
      target: reference,
      owner: ownerOf(target),
      verification,
      tests: totals.test,
      depthLimited: deeper,
      total: rows.length,
      offset,
      nextOffset: next < rows.length ? next : null,
      omitted: {
        warnings: totals.warning - included.warning,
        tests: totals.test - included.test,
        decisions: totals.decision - included.decision,
        facts: totals.fact - included.fact,
        excerpts: totals.excerpt - included.excerpt,
        withheld,
      },
      budget: { tokens, bytesPerToken, estimatedTokens: 0 },
      ...(requiredTokens !== undefined && { requiredTokens }),
      items,
    };
  }

  const items: TaskContextItem[] = [];
  for (const candidate of rows.slice(offset, offset + limit)) {
    items.push(candidate);
    if (estimate(page(items)) <= tokens) continue;
    items.pop();
    break;
  }
  let result = page(items);
  if (!items.length && result.nextOffset !== null) {
    const expanded = page([rows[offset]!]);
    for (;;) {
      const minimum = estimate(expanded);
      if (minimum <= expanded.budget.tokens) break;
      expanded.budget.tokens = minimum;
    }
    if (expanded.budget.tokens > maxTokens)
      throw new Error(
        'This task item exceeds the maximum budget. Review the selected source locally.',
      );
    result = page(items, expanded.budget.tokens);
  }
  if (estimate(result) > tokens)
    throw new Error('Increase the task budget to include the target and continuation.');
  return result;
}

/** Use the same disclosure and scope rules for both task transports. */
export function readTaskProfile(
  root: string,
  graph: BackendImpactGraph,
  selector: string,
  options: TaskProfileOptions,
  session: ContextSession,
): Promise<
  | Awaited<ReturnType<typeof packTaskContext>>
  | ReturnType<typeof taskBrief>
  | SessionPatch<Awaited<ReturnType<typeof packTaskContext>>>
>;
export function readTaskProfile(
  root: string,
  graph: BackendImpactGraph,
  selector: string,
  options?: TaskProfileOptions,
): Promise<Awaited<ReturnType<typeof packTaskContext>> | ReturnType<typeof taskBrief>>;
export async function readTaskProfile(
  root: string,
  rawGraph: BackendImpactGraph,
  selector: string,
  options: TaskProfileOptions = {},
  session: ContextSession = {},
) {
  validateSession(session);
  if (!options.profile && session.session !== undefined)
    throw new Error('Use the auto task profile for sessions.');
  if (!options.profile && (options.limit !== undefined || options.evidence))
    throw new Error('Use the auto task profile for a row limit or source excerpts.');
  const policy = await disclosurePolicy(root);
  if (!policy.allowsText(selector)) throw new Error('Task selector withheld.');
  const { graph, withheld } = discloseGraph(rawGraph, policy);
  const shared = {
    ...options,
    filtered: !!options.filtered || withheld > 0,
    ...(options.decisions && {
      decisions: options.decisions.filter(
        ({ id, selector, note, source, test, gitRevision }) =>
          [id, selector, note, gitRevision ?? ''].every(policy.allowsText) &&
          (!source || policy.allowsPath(source.file)) &&
          (!test || policy.allowsPath(test)),
      ),
    }),
  };
  if (options.profile !== 'auto') return taskBrief(graph, selector, shared);
  const page = await packTaskContext(
    graph,
    selector,
    { ...shared, scope: root, withheld },
    (target, items) => fieldEvidence(root, target, items, policy),
  );
  if (session.session === undefined) return page;
  return sessionPage(
    root,
    session,
    [
      'task',
      options.profile,
      selector,
      page.target.slice(0, 3),
      policy.revision,
      shared.filtered,
      !!options.decisions,
      !!options.evidence,
      options.tokens,
      options.limit,
      page.offset,
    ],
    page,
  );
}
