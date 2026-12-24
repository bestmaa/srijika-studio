import { planAffectedTests } from './affected-tests.js';
import { ownerOf, taskMatches } from './context.js';
import { digest, type BackendImpactGraph, type ImpactNode } from './impact.js';

export interface TaskDecision {
  id: string;
  selector: string;
  note: string;
  revision: string;
  category?: 'decision' | 'rejected' | 'fix' | 'dependency';
  source?: { file: string; line: number; column: number };
  test?: string;
  gitRevision?: string;
  stale?: boolean | null;
}

export interface TaskBriefOptions {
  filtered?: boolean;
  tokens?: number;
  offset?: number;
  revision?: string;
  decisions?: readonly TaskDecision[];
}

export function taskSourceReference(node: ImpactNode) {
  const { file, line, column } = node.location;
  return { id: node.id, kind: node.kind, file, line, column };
}

function interleave(groups: readonly unknown[][]) {
  const entries: unknown[] = [];
  for (let i = 0; groups.some((group) => group.length > i); i++) {
    for (const group of groups) if (i < group.length) entries.push(group[i]);
  }
  return entries;
}

export function taskVerification(graph: BackendImpactGraph, selector: string, filtered?: boolean) {
  const plan = planAffectedTests(graph, [selector]);
  if (filtered) {
    plan.mode = 'fallback';
    plan.warnings.unshift('Connections were excluded for privacy. Run the full suite.');
  }
  return plan;
}

export function taskBrief(
  graph: BackendImpactGraph,
  selector: string,
  options: TaskBriefOptions = {},
) {
  const { tokens = 1500, offset = 0 } = options;
  if (!Number.isSafeInteger(tokens) || tokens < 256 || tokens > 16384)
    throw new Error('Use a task budget between 256 and 16384 tokens.');
  if (!Number.isSafeInteger(offset) || offset < 0 || (offset > 0 && !options.revision))
    throw new Error('Use a nonnegative offset and supply the first revision for later pages.');
  const { target, found, deeper } = taskMatches(graph, selector);
  const decisions = (options.decisions ?? []).filter((d) => d.selector === target.id);
  const revision = digest(JSON.stringify([graph.revision, target.id, decisions]));
  if (options.revision !== undefined && options.revision !== revision)
    throw new Error('Task changed. Repeat the first page.');
  const plan = taskVerification(graph, target.id, options.filtered);
  const contracts: unknown[] = [],
    clients: unknown[] = [],
    related: unknown[] = [];
  for (const { node, relation, path, reason } of found) {
    if (node.kind === 'test') continue;
    const group = ['operation', 'contract', 'route', 'policy', 'grant', 'gateway'].includes(
      node.kind,
    )
      ? contracts
      : ['client', 'request', 'screen', 'hook'].includes(node.kind)
        ? clients
        : related;
    group.push({
      ...taskSourceReference(node),
      owner: ownerOf(node),
      relation,
      distance: path.length,
      ...(reason.includes('(inferred)') && { inferred: true }),
    });
  }
  const entries = interleave([
    plan.warnings.map((message) => ({ kind: 'warning', message })),
    decisions.map(({ id, note, revision: at, category, source, test, stale }) => ({
      kind: 'decision',
      id,
      note,
      ...(category && { category }),
      ...(source && { source }),
      ...(test && { test }),
      stale: at !== graph.revision || (stale === undefined ? false : stale),
    })),
    contracts,
    clients,
    plan.tests.map(({ file }) => ({ kind: 'test', file })),
    related,
  ]);
  if (offset > entries.length) throw new Error('Offset exceeds task results.');
  const items: unknown[] = [];
  const result = {
    version: 1,
    revision,
    target: taskSourceReference(target),
    owner: ownerOf(target),
    verification: plan.mode === 'fallback' ? 'full-suite' : 'selected',
    warnings: plan.warnings.length,
    tests: plan.tests.length,
    depthLimited: deeper,
    total: entries.length,
    offset,
    nextOffset: null as number | null,
    items,
  };
  const fits = () => Buffer.byteLength(JSON.stringify(result)) <= tokens * 3;
  if (!fits()) throw new Error('Increase the task budget to include the target.');
  for (const entry of entries.slice(offset, offset + 100)) {
    const next = offset + items.length + 1;
    const previous = result.nextOffset;
    result.nextOffset = next < entries.length ? next : null;
    items.push(entry);
    if (!fits()) {
      if (items.length === 1) throw new Error('Increase the task budget to include the next item.');
      items.pop();
      result.nextOffset = previous;
      break;
    }
  }
  return result;
}
