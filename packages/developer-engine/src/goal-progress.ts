import { digest } from './backend/impact.js';
import type { GoalHost, ProjectGoal, GoalBlocker } from './goal-model.js';
import type { WorkBudgetSnapshot } from './work-budget.js';
import type { WorkScope } from './work-permissions.js';

export interface GoalProgressQuery {
  ids?: readonly string[];
  offset?: number;
  limit?: number;
  pageRevision?: string;
}

interface ReviewedChecks {
  report: {
    status: 'preview' | 'verified' | 'failed';
    checkoutRevision?: string;
    revision: string;
    tree: string;
    checks?: number;
    mode: 'full' | 'selected';
  };
  matches: readonly { criterion: string; proof: string }[];
}

export interface GoalProgressHost extends Pick<GoalHost, 'boundary' | 'permitted'> {
  budget?: (scope: WorkScope) => WorkBudgetSnapshot | undefined;
  integration?: (scope: WorkScope) => ReviewedChecks | undefined;
}

function checked(goal: ProjectGoal, result: ReviewedChecks | undefined) {
  if (!result) return null;
  const { report, matches } = result;
  if (
    report.status !== 'verified' ||
    report.checkoutRevision !== goal.revision ||
    !report.checks ||
    !Number.isSafeInteger(report.checks) ||
    report.checks < 1 ||
    !['full', 'selected'].includes(report.mode) ||
    !/^[a-f0-9]{64}$/.test(report.revision) ||
    !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(report.tree) ||
    matches.length > goal.criteria.length
  )
    return null;
  const positions = goal.criteria.flatMap((criterion, index) =>
    matches.some((pair) => pair.criterion === criterion && pair.proof === goal.evidence[index])
      ? [index + 1]
      : [],
  );
  if (!positions.length) return null;
  const { revision, tree, checks, mode } = report;
  return { revision, tree, checks, mode, positions };
}

function resources(scope: WorkScope, snapshot?: WorkBudgetSnapshot) {
  if (!snapshot || snapshot.task !== scope.task || snapshot.revision !== scope.revision)
    return null;
  const { measured, receipts, enforcement } = snapshot;
  const read = (value: number | null) =>
    receipts && value !== null && Number.isSafeInteger(value) && value >= 0 ? value : null;
  return {
    receipts,
    enforcement,
    durationMs: read(measured.durationMs),
    tokens: read(measured.tokens),
    costMicros: read(measured.costMicros),
  };
}

export type GoalProgressNext =
  | 'none'
  | 'revalidate'
  | 'review-retries'
  | 'resolve-dependencies'
  | 'resolve-requirements'
  | 'start'
  | 'collect-evidence'
  | 'resume';

function nextStep(goal: ProjectGoal, blockers: Set<GoalBlocker>): GoalProgressNext {
  if (goal.state === 'cancelled') return 'none';
  if (blockers.has('revision')) return 'revalidate';
  if (blockers.has('retries')) return 'review-retries';
  if (blockers.has('dependency')) return 'resolve-dependencies';
  if (blockers.size) return 'resolve-requirements';
  if (goal.state === 'verified') return 'none';
  if (goal.state === 'queued') return 'start';
  if (goal.state === 'active') return 'collect-evidence';
  return 'resume';
}

export function buildGoalProgress(
  root: string,
  revision: string,
  goals: ProjectGoal[],
  verified: Map<string, string>,
  { ids, offset = 0, limit = 10, pageRevision }: GoalProgressQuery,
  host: GoalProgressHost,
) {
  const visible = new Map(goals.map((goal) => [goal.id, goal]));
  if (ids && (!ids.length || ids.length > 32 || ids.some((id) => !visible.has(id))))
    throw new Error('Choose one to 32 available goals or omit IDs for all.');
  const selected = ids ? new Set(ids) : undefined;
  const confirmed = new Map<string, boolean>();
  function complete(id: string): boolean {
    const known = confirmed.get(id);
    if (known !== undefined) return known;
    const goal = visible.get(id);
    const valid =
      goal?.state === 'verified' && goal.revision === revision && goal.dependsOn.every(complete);
    confirmed.set(id, valid);
    return valid;
  }
  const totals = {
    goals: 0,
    criteria: 0,
    verified: 0,
    manual: 0,
    tested: 0,
    remaining: 0,
    stale: 0,
    cancelled: 0,
  };
  const rows = goals
    .filter((g) => !selected || selected.has(g.id))
    .map((goal) => {
      const { id, state, dependsOn, failures, retries } = goal;
      const scope = { root, revision, task: id };
      const cancelled = state === 'cancelled';
      const stale = !cancelled && goal.revision !== revision;
      const valid = complete(id);
      const dependencies = cancelled ? [] : dependsOn.filter((dep) => !complete(dep));
      const blocked = new Set<GoalBlocker>(
        goal.blockedBy.filter((b) => b !== 'dependency' && b !== 'revision'),
      );
      if (dependencies.length) blocked.add('dependency');
      if (stale) blocked.add('revision');
      const integration = valid ? checked(goal, host.integration?.(scope)) : null;
      const criteria = goal.criteria.map((_, index) => {
        const evidence = cancelled
          ? 'cancelled'
          : valid
            ? integration?.positions.includes(index + 1)
              ? 'tested'
              : 'manual'
            : stale && state === 'verified'
              ? 'stale'
              : 'remaining';
        totals.criteria++;
        totals[evidence]++;
        if (valid) totals.verified++;
        if (evidence === 'stale') totals.remaining++;
        return evidence;
      });
      totals.goals++;
      return {
        id,
        state,
        stale,
        criteria,
        integration,
        lastVerifiedRevision: verified.get(id) ?? null,
        dependencies: dependencies.filter((dep) => visible.has(dep)),
        withheldDependency: dependencies.some((dep) => !visible.has(dep)),
        blockedBy: [...blocked],
        next: nextStep(goal, blocked),
        steps: goal.steps.length,
        failures,
        retries,
        consumed: resources(scope, host.budget?.(scope)),
      };
    });
  const hash = digest(JSON.stringify([revision, rows]));
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 32 ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    offset > rows.length ||
    (offset > 0 && !pageRevision) ||
    (pageRevision !== undefined && pageRevision !== hash)
  )
    throw new Error(
      'Invalid or stale progress page. Restart at offset zero with a limit of 1 to 32.',
    );
  const page = {
    version: 1,
    revision,
    pageRevision: hash,
    offset,
    nextOffset: null as number | null,
    totals,
    remainingDurationMs: null,
    uncertainty: 'insufficient-history',
    goals: [] as typeof rows,
  };
  for (const row of rows.slice(offset, offset + limit)) {
    const next = offset + page.goals.length + 1;
    page.nextOffset = next < rows.length ? next : null;
    page.goals.push(row);
    if (Buffer.byteLength(JSON.stringify(page)) > 8192) {
      page.goals.pop();
      if (!page.goals.length) throw new Error('Progress exceeds page size.');
      page.nextOffset = next - 1;
      break;
    }
  }
  return page;
}
