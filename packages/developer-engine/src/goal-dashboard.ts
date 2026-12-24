import {
  classifySrijikaArchitecturePath,
  parseSrijikaProjectConfig,
} from '@srijika/architecture-rules';
import { artifactInventory } from './artifact-inventory.js';
import { projectIdentity } from './artifact-store.js';
import { digest } from './backend/impact.js';
import { disclosurePolicy } from './disclosure.js';
import { goalProgress, goalSnapshot } from './project-goals.js';
import { listClaims } from './project-claims.js';
import { SrijikaProjectFileSystem } from './project-filesystem.js';
import { buildInputs } from './workspace-build-plan.js';
import type { WorkBudgetSnapshot } from './work-budget.js';
import type { WorkScope } from './work-permissions.js';
import type {
  DashboardAmounts,
  DashboardCheckKind,
  DashboardReceipt,
  GoalDashboard,
  GoalDashboardHost,
  GoalDashboardOptions,
  GoalDashboardRow,
} from './goal-dashboard-model.js';

export type * from './goal-dashboard-model.js';

const kinds = ['build', 'tests', 'device', 'integration'] as const;
const states = ['verified', 'failed', 'blocked', 'skipped'];
const runtimes = ['browser', 'desktop', 'mobile', 'headless'];
const revisionPattern = /^[a-f0-9]{64}$/u;
const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const millis = (value: unknown): number | null =>
  typeof value === 'number' &&
  Number.isFinite(value) &&
  value >= 0 &&
  value <= Number.MAX_SAFE_INTEGER
    ? value
    : null;
const count = (value: unknown): number | null => (isCount(value) ? value : null);
function optional<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

function exact(scope: WorkScope | undefined, expected: WorkScope) {
  return (
    scope?.root === expected.root &&
    scope.task === expected.task &&
    scope.revision === expected.revision
  );
}

function validReceipt(row: DashboardReceipt) {
  return (
    typeof row.scope.revision === 'string' &&
    revisionPattern.test(row.scope.revision) &&
    states.includes(row.state) &&
    (row.checks === undefined || isCount(row.checks)) &&
    (row.failedChecks === undefined || isCount(row.failedChecks)) &&
    (row.checks === undefined ||
      row.failedChecks === undefined ||
      row.failedChecks <= row.checks) &&
    (row.state !== 'verified' || (isCount(row.checks) && row.checks > 0 && row.failedChecks === 0))
  );
}

function selectedRows(scope: WorkScope, provided: readonly DashboardReceipt[] | undefined) {
  const rows: DashboardReceipt[] = [];
  const unavailable = new Set<DashboardCheckKind>();
  if (provided === undefined) return { rows, unavailable };
  if (!Array.isArray(provided) || provided.length > 32)
    return { rows, unavailable: new Set(kinds) };

  const matching = (provided as readonly DashboardReceipt[]).filter(
    (row) => row?.scope?.root === scope.root && row.scope.task === scope.task,
  );
  for (const kind of kinds) {
    const candidates = matching.filter((row) => row.kind === kind);
    if (!candidates.length) continue;
    if (candidates.some((row) => !isCount(row.sequence))) {
      unavailable.add(kind);
      continue;
    }
    candidates.sort((a, b) => b.sequence - a.sequence);
    const unique = new Map<number, number>();
    for (const row of candidates) unique.set(row.sequence, (unique.get(row.sequence) ?? 0) + 1);
    const latest = candidates[0]!;
    if (!validReceipt(latest) || unique.get(latest.sequence) !== 1) {
      unavailable.add(kind);
      continue;
    }
    rows.push(...candidates.filter((row) => unique.get(row.sequence) === 1 && validReceipt(row)));
  }
  return { rows: rows.sort((a, b) => b.sequence - a.sequence), unavailable };
}

async function projectReadAllowed(host: GoalDashboardHost, root: string, revision: string) {
  if (!host.boundary && !host.permitted) return true;
  const scope = host.projectScope;
  if (
    !scope ||
    scope.root !== root ||
    scope.revision !== revision ||
    !/^[a-z][a-z0-9_.-]{0,63}$/u.test(scope.task)
  )
    return false;
  try {
    if (host.permitted && !(await host.permitted(scope, 'read'))) return false;
    return (
      !host.boundary ||
      (
        await host.boundary.check({
          scope,
          capability: 'read',
          action: 'dashboard.storage',
          paths: ['.'],
        })
      ).allowed
    );
  } catch {
    return false;
  }
}

function amounts(value: DashboardAmounts | undefined): DashboardAmounts {
  return {
    durationMs: count(value?.durationMs),
    tokens: count(value?.tokens),
    costMicros: count(value?.costMicros),
  };
}

function budget(
  scope: WorkScope,
  entry: WorkBudgetSnapshot | undefined,
): GoalDashboardRow['usage'] {
  if (!entry || entry.task !== scope.task || entry.revision !== scope.revision) return null;
  const measured = amounts(entry.receipts > 0 ? entry.measured : undefined);
  const estimated = amounts(entry.receipts > 0 ? entry.estimated : undefined);
  const observed = (value: DashboardAmounts) =>
    value.durationMs !== null || value.tokens !== null || value.costMicros !== null;
  return observed(measured) || observed(estimated) ? { measured, estimated } : null;
}

function checkSummary(
  { rows, unavailable }: ReturnType<typeof selectedRows>,
  scope: WorkScope,
  fallback: { tested: boolean; deviceBlocked: boolean },
) {
  const verification: GoalDashboardRow['verification'] = {
    build: 'unavailable',
    tests: 'unavailable',
    device: fallback.deviceBlocked ? 'blocked' : 'unavailable',
    integration: fallback.tested ? 'verified' : 'unavailable',
  };
  for (const kind of kinds) {
    if (unavailable.has(kind)) {
      verification[kind] = 'unavailable';
      continue;
    }
    const latest = rows.find((row) => row.kind === kind);
    if (latest)
      verification[kind] = latest.scope.revision === scope.revision ? latest.state : 'stale';
  }
  const current = rows.filter((row) => row.scope.revision === scope.revision);
  const newest = current[0];
  const failed = current.find((row) => row.state === 'failed');
  const errors = kinds.flatMap((kind) => {
    const count = rows.filter((row) => row.kind === kind && row.state === 'failed').length;
    return count ? [{ kind, count }] : [];
  });
  return { verification, newest, failed, errors };
}

function comparable(
  rows: DashboardReceipt[],
  key: string | undefined,
): GoalDashboard['performance'] {
  const seen = new Map<string, string>();
  const groups = new Map<
    string,
    {
      kind: DashboardCheckKind;
      runtime: 'browser' | 'desktop' | 'mobile' | 'headless';
      physical: boolean;
      samples: number[];
    }
  >();
  for (const row of rows) {
    const { cohort } = row;
    const duration = millis(row.elapsedMs);
    if (
      !cohort ||
      !revisionPattern.test(cohort.key) ||
      !revisionPattern.test(cohort.observation) ||
      !runtimes.includes(cohort.runtime) ||
      typeof cohort.physical !== 'boolean'
    )
      continue;
    const id = JSON.stringify([cohort.key, row.kind, cohort.runtime, cohort.physical]);
    const facts = JSON.stringify([
      id,
      row.state,
      duration,
      row.checks ?? null,
      row.failedChecks ?? null,
      count(row.storageBytes),
    ]);
    const prior = seen.get(cohort.observation);
    if (prior !== undefined) {
      if (prior !== facts) return null;
      continue;
    }
    seen.set(cohort.observation, facts);
    if (row.state !== 'verified' || duration === null || (key && key !== cohort.key)) continue;
    let group = groups.get(id);
    if (!group) {
      group = { kind: row.kind, runtime: cohort.runtime, physical: cohort.physical, samples: [] };
      groups.set(id, group);
    }
    group.samples.push(duration);
  }
  if (groups.size !== 1) return null;
  const { samples, ...labels } = groups.values().next().value!;
  if (samples.length < 2) return null;
  samples.sort((a, b) => a - b);
  const median =
    samples.length % 2
      ? samples[(samples.length - 1) / 2]!
      : (samples[samples.length / 2 - 1]! + samples[samples.length / 2]!) / 2;
  return {
    ...labels,
    samples: samples.length,
    medianMs: median,
    p95Ms: samples[Math.ceil(samples.length * 0.95) - 1]!,
    maxMs: samples.at(-1)!,
  };
}

export async function goalDashboard(
  root: string,
  options: GoalDashboardOptions = {},
  host: GoalDashboardHost = {},
): Promise<GoalDashboard> {
  const {
    ids,
    offset = 0,
    limit = 10,
    pageRevision,
    includeStorage = false,
    includeIssueReferences = false,
    performanceGroup,
  } = options;
  if (
    !isCount(offset) ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 16 ||
    (offset > 0 && !pageRevision) ||
    (pageRevision !== undefined && !revisionPattern.test(pageRevision)) ||
    (performanceGroup !== undefined && !revisionPattern.test(performanceGroup))
  )
    throw new Error('Choose a current dashboard page with at most sixteen tasks.');
  const fs = await SrijikaProjectFileSystem.open(root);
  const [identity, policy] = await Promise.all([projectIdentity(fs), disclosurePolicy(fs.root)]);
  const source = host.evidenceRevision?.() ?? '';
  if (source && !revisionPattern.test(source))
    throw new Error('Invalid dashboard evidence revision.');
  const mutableEvidence = !!host.receipts || (includeIssueReferences && !!host.issue);
  if (mutableEvidence && !source && offset > 0)
    throw new Error('Supply an evidence revision to paginate dashboard receipts or issue data.');
  const usage = new Map<string, WorkBudgetSnapshot | undefined>();
  const progressHost = {
    ...(host.permitted && { permitted: host.permitted.bind(host) }),
    ...(host.boundary && { boundary: host.boundary }),
    integration: (scope: WorkScope) => optional(() => host.integration?.(scope)),
    budget(scope: WorkScope) {
      if (!usage.has(scope.task))
        usage.set(
          scope.task,
          optional(() => host.budget?.(scope)),
        );
      return usage.get(scope.task);
    },
  };
  const selection = { ...(ids && { ids }), limit };
  const initial = await goalProgress(fs.root, selection, progressHost);
  if (offset > initial.totals.goals) throw new Error('Choose a current dashboard offset.');
  const page =
    offset === 0
      ? initial
      : await goalProgress(
          fs.root,
          {
            ...selection,
            offset,
            pageRevision: initial.pageRevision,
          },
          progressHost,
        );
  const visible = new Set(page.goals.map((goal) => goal.id));
  const canReadProject = includeStorage && (await projectReadAllowed(host, fs.root, page.revision));
  const [claims, inventory, goals, architecture] = await Promise.all([
    listClaims(fs.root).catch(() => null),
    canReadProject ? artifactInventory(fs.root).catch(() => null) : null,
    goalSnapshot(fs.root, host),
    fs
      .isRegularFile('srijika.config.json')
      .then((configured) =>
        configured
          ? fs
              .readText('srijika.config.json', 64 * 1024)
              .then(({ source }) => parseSrijikaProjectConfig(source).architecture)
          : undefined,
      )
      .catch(() => undefined),
  ]);
  if ((claims && claims.revision !== page.revision) || goals.revision !== page.revision)
    throw new Error('Dashboard sources changed. Refresh the first page.');
  const accessibleGoals = new Set(goals.goals.map((goal) => goal.id));
  const selectedGoals = ids
    ? new Set(ids.filter((id) => accessibleGoals.has(id)))
    : accessibleGoals;
  if (
    selectedGoals.size !== page.totals.goals ||
    page.goals.some((goal) => !selectedGoals.has(goal.id))
  )
    throw new Error('Dashboard access changed. Refresh the first page.');
  const claimRows =
    claims?.claims.filter(
      (claim) => claim.local && claim.stale === false && selectedGoals.has(claim.goal),
    ) ?? [];
  const visibleClaims = new Set(
    claimRows
      .filter((claim) => claim.path !== '[withheld]')
      .map(({ goal, path }) => JSON.stringify([goal, path])),
  );
  const storage = inventory ? { bytes: inventory.bytes, artifacts: inventory.owned.length } : null;
  const identityStamp = digest(
    JSON.stringify([
      identity,
      policy.revision,
      initial.pageRevision,
      source,
      includeStorage,
      includeIssueReferences,
      performanceGroup ?? null,
      storage,
      [...visibleClaims].sort(),
    ]),
  );
  if (pageRevision !== undefined && pageRevision !== identityStamp)
    throw new Error('Dashboard changed. Refresh the first page.');
  const issueLinks = new Map(
    includeIssueReferences && host.issue
      ? goals.goals
          .filter((goal) => visible.has(goal.id) && goal.issue)
          .map((goal) => [goal.id, goal.issue!])
      : [],
  );

  const result: GoalDashboard = {
    version: 1,
    revision: page.revision,
    pageRevision: identityStamp,
    offset,
    nextOffset: page.nextOffset,
    totals: page.totals,
    rows: [],
    storage,
    performance: null,
  };
  const observations: DashboardReceipt[] = [];
  for (const goal of page.goals) {
    const scope = { root: fs.root, task: goal.id, revision: page.revision };
    const recorded = selectedRows(
      scope,
      optional(() => host.receipts?.(scope)),
    );
    const { verification, newest, failed, errors } = checkSummary(recorded, scope, {
      tested: !!goal.integration,
      deviceBlocked: goal.blockedBy.includes('device'),
    });
    const owned = claimRows.filter((claim) => claim.goal === goal.id);
    const paths = [...new Set(owned.map((claim) => claim.path))].sort();
    const ownership: GoalDashboardRow['ownership'] =
      !claims || paths.includes('[withheld]')
        ? { state: 'unknown', paths: null, kinds: [] }
        : {
            state: paths.length ? 'claimed' : 'unclaimed',
            paths: paths.length,
            kinds: [
              ...new Set(
                paths.map(
                  (file) =>
                    classifySrijikaArchitecturePath(file, architecture ? { architecture } : {})
                      .kind,
                ),
              ),
            ].sort(),
          };
    const link = issueLinks.get(goal.id);
    const issue = link && optional(() => host.issue?.(scope));
    const issueRef =
      link &&
      issue &&
      exact(issue.scope, scope) &&
      issue.issueId === link.id &&
      issue.repository === link.repository &&
      isCount(issue.number) &&
      issue.number > 0 &&
      (issue.state === 'open' || issue.state === 'closed') &&
      policy.allowsText(issue.repository)
        ? { number: issue.number, state: issue.state }
        : null;
    const consumed = budget(scope, usage.get(goal.id));
    const row: GoalDashboardRow = {
      id: 'task-' + digest(identity + ':' + goal.id).slice(0, 16),
      state:
        goal.state === 'verified'
          ? goal.stale
            ? 'stale'
            : goal.criteria.every((criterion) => criterion === 'manual' || criterion === 'tested')
              ? 'verified'
              : 'unverified'
          : goal.state,
      stale: goal.stale,
      next: goal.next,
      criteria: [...goal.criteria],
      ownership,
      verification,
      usage: consumed,
      elapsedMs: consumed?.measured.durationMs ?? millis(newest?.elapsedMs),
      storageBytes: count(newest?.storageBytes),
      failedChecks: count(failed?.failedChecks),
      errors,
      issue: issueRef,
    };
    result.rows.push(row);
    if (Buffer.byteLength(JSON.stringify(result)) > 7_680) {
      result.rows.pop();
      result.nextOffset = offset + result.rows.length;
      if (!result.rows.length) throw new Error('Dashboard row exceeds the page budget.');
      break;
    }
    observations.push(...recorded.rows.filter((receipt) => exact(receipt.scope, scope)));
  }
  if (mutableEvidence && !source && result.nextOffset !== null)
    throw new Error('Supply an evidence revision to paginate dashboard receipts or issue data.');
  result.performance = comparable(observations, performanceGroup);
  // Recheck access to prerequisites outside the requested page after invoking host callbacks.
  if (progressHost.permitted || progressHost.boundary) {
    await goalProgress(
      fs.root,
      { ...selection, offset, pageRevision: initial.pageRevision },
      progressHost,
    );
    if (canReadProject && !(await projectReadAllowed(host, fs.root, page.revision)))
      throw new Error('Dashboard access changed. Refresh the first page.');
  }
  if (
    (await projectIdentity(fs)) !== identity ||
    (await disclosurePolicy(fs.root)).revision !== policy.revision ||
    (await buildInputs(fs)).revision !== page.revision ||
    (canReadProject && !(await projectReadAllowed(host, fs.root, page.revision))) ||
    (host.evidenceRevision?.() ?? '') !== source
  )
    throw new Error('Dashboard sources changed. Refresh the first page.');
  return result;
}
