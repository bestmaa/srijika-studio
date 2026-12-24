import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runSrijikaCli } from '../../packages/cli/src/cli';
import {
  createGoals,
  checkpointGoal,
  goalSnapshot,
  goalProgress,
} from '../../packages/developer-engine/src/project-goals';
import { acquireClaim } from '../../packages/developer-engine/src/project-claims';
import { withArtifactBuild } from '../../packages/developer-engine/src/artifact-io';
import {
  goalDashboard,
  type DashboardReceipt,
  type GoalDashboard,
  type GoalDashboardHost,
} from '../../packages/developer-engine/src/goal-dashboard';
import { WorkBudget } from '../../packages/developer-engine/src/work-budget';
import {
  createWorkPermissions,
  type WorkScope,
} from '../../packages/developer-engine/src/work-permissions';

let home: string, root: string, revision: string;
const path = 'src/features/catalog/model.logic.ts';
const repository = 'example/private-catalog';
async function put(file: string, text: string) {
  await mkdir(dirname(join(root, file)), { recursive: true });
  await writeFile(join(root, file), text);
}
beforeEach(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), 'goal-dashboard-')));
  root = join(home, 'workspace');
  vi.stubEnv('XDG_STATE_HOME', home);
  await mkdir(root);
  await put(path, 'export const data = 1;\n');
  revision = (await goalSnapshot(root)).revision;
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await rm(home, { recursive: true, force: true });
});

const scope = (task: string, at = revision): WorkScope => ({ root, task, revision: at });
const goal = (id: string) => ({
  id,
  title: 'Catalog internal planning',
  criteria: ['Inspect hidden fulfillment branch'],
});

async function evidenceFixture() {
  await createGoals(root, [
    { ...goal('warehouse-task'), requires: ['device'] },
    { ...goal('catalog-task'), issue: { repository, id: 19387 } },
  ]);
  await checkpointGoal(root, 'warehouse-task', { action: 'start', revision });
  await checkpointGoal(root, 'catalog-task', { action: 'start', revision });
  expect(
    await acquireClaim(root, {
      goal: 'catalog-task',
      owner: 'local-reviewer',
      base: revision,
      path,
    }),
  ).toMatchObject({ acquired: true });
  const ledger = new WorkBudget({ root, revision, enforcement: 'managed' });
  const entry = ledger.reserve(scope('catalog-task'), {
    durationMs: 300,
    tokens: 90,
    costMicros: 400,
    priceSource: 'quote',
  });
  if (!entry.allowed) throw new Error('Fixture reservation unavailable.');
  ledger.start(entry.id);
  ledger.settle(entry.id, { durationMs: 200, tokens: 55, costMicros: 290, priceSource: 'receipt' });
  const privateField = Object.assign(
    {
      scope: scope('catalog-task'),
      kind: 'tests',
      state: 'verified',
      sequence: 5,
    } as const,
    { internalError: 'credential marker keystore-inventory' },
  );
  const host: GoalDashboardHost = {
    evidenceRevision: () => 'c'.repeat(64),
    budget: ({ task }) => ledger.snapshot(task),
    issue: (scope) => ({ scope, repository, issueId: 19387, number: 12, state: 'open' }),
    receipts: ({ task }) =>
      task === 'warehouse-task'
        ? [
            { scope: scope(task), kind: 'device', sequence: 1, state: 'skipped' },
            {
              scope: scope(task, 'a'.repeat(64)),
              kind: 'tests',
              sequence: 2,
              state: 'verified',
              checks: 4,
              failedChecks: 0,
              elapsedMs: 999,
            },
            {
              scope: scope(task),
              kind: 'integration',
              sequence: 3,
              state: 'failed',
              failedChecks: 2,
            },
          ]
        : [
            privateField,
            {
              scope: scope(task),
              kind: 'build',
              sequence: 1,
              state: 'verified',
              checks: 1,
              failedChecks: 0,
              storageBytes: 120,
              elapsedMs: 45,
            },
            {
              scope: { ...scope(task), root: join(root, 'other') },
              kind: 'tests',
              sequence: 4,
              state: 'verified',
              checks: 1,
              failedChecks: 0,
            },
          ],
  };
  return host;
}

it('joins blocked, stale, skipped and failed evidence and preserves private task data offline', async () => {
  const host = await evidenceFixture();
  const fetcher = vi.spyOn(globalThis, 'fetch');
  const offline = await goalDashboard(root, {}, host);
  expect(fetcher).not.toHaveBeenCalled();
  const [warehouse, catalog] = offline.rows;
  expect(warehouse).toMatchObject({
    state: 'blocked',
    criteria: ['remaining'],
    usage: null,
    issue: null,
    elapsedMs: null,
    verification: {
      build: 'unavailable',
      tests: 'stale',
      device: 'skipped',
      integration: 'failed',
    },
    failedChecks: 2,
    errors: [{ kind: 'integration', count: 1 }],
  });
  expect(catalog).toMatchObject({
    state: 'active',
    usage: {
      measured: { durationMs: 200, tokens: 55, costMicros: 290 },
      estimated: { durationMs: 300, tokens: 90, costMicros: 400 },
    },
    issue: null,
    elapsedMs: 200,
    storageBytes: 120,
    verification: {
      build: 'verified',
      tests: 'unavailable',
      device: 'unavailable',
      integration: 'unavailable',
    },
    ownership: { state: 'claimed', paths: 1, kinds: ['feature'] },
  });
  expect(JSON.stringify(offline)).not.toMatch(
    /warehouse-task|catalog-task|private-catalog|hidden fulfillment|local-reviewer|model\.logic|keystore-inventory/,
  );
  const selected = await goalDashboard(root, { includeIssueReferences: true }, host);
  expect(selected.rows[1]?.issue).toEqual({ number: 12, state: 'open' });
  expect(JSON.stringify(selected)).not.toContain(repository);
  expect(fetcher).not.toHaveBeenCalled();
  expect(offline.totals).toEqual((await goalProgress(root, {}, host)).totals);
});

it('reconciles task totals with the CLI, retains absent counters, and rejects stale pages', async () => {
  await evidenceFixture();
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  const cli = (command: string) =>
    runSrijikaCli(['goals', command, '--project', root, '--json', '--limit', '1']);
  expect(await cli('progress')).toBe(0);
  const progress = JSON.parse(String(output.mock.lastCall?.[0])) as {
    totals: GoalDashboard['totals'];
  };
  expect(await cli('dashboard')).toBe(0);
  const first = JSON.parse(String(output.mock.lastCall?.[0])) as GoalDashboard;
  expect(first.totals).toEqual(progress.totals);
  expect(first.rows[0]).toMatchObject({ usage: null, storageBytes: null, issue: null });
  expect(first.nextOffset).toBe(1);
  const second = await goalDashboard(root, {
    offset: first.nextOffset!,
    limit: 1,
    pageRevision: first.pageRevision,
  });
  expect(second.totals).toEqual(first.totals);
  expect(second.nextOffset).toBeNull();
  await checkpointGoal(root, 'catalog-task', {
    action: 'checkpoint',
    revision,
    step: 'bounded-progress',
  });
  await expect(
    goalDashboard(root, { offset: 1, pageRevision: first.pageRevision }),
  ).rejects.toThrow(/Dashboard changed/);
});

it('keeps storage scoped and compares only independent same-cohort observations', async () => {
  await evidenceFixture();
  const directory = '.srijika/artifacts/web/dashboard-fixture';
  await withArtifactBuild(root, directory, 'web', () =>
    put(directory + '/bundle.js', 'export const ready = true;\n'),
  );
  const receipts = [20, 60].map((elapsedMs, index): DashboardReceipt => ({
    scope: scope('catalog-task'),
    kind: 'tests',
    state: 'verified',
    checks: 2,
    failedChecks: 0,
    elapsedMs,
    sequence: index + 1,
    cohort: {
      key: 'b'.repeat(64),
      runtime: 'headless',
      physical: false,
      observation: String(index).repeat(64),
    },
  }));
  const host = { receipts: (scope: WorkScope) => (scope.task === 'catalog-task' ? receipts : []) };
  const summary = await goalDashboard(root, { includeStorage: true }, host);
  expect(summary.storage).toEqual({ bytes: 27, artifacts: 1 });
  expect(summary.performance).toEqual({
    kind: 'tests',
    runtime: 'headless',
    physical: false,
    samples: 2,
    medianMs: 40,
    p95Ms: 60,
    maxMs: 60,
  });
  const duplicate = { ...receipts[0]!, sequence: 3 };
  receipts.push(duplicate);
  expect((await goalDashboard(root, {}, host)).performance).toMatchObject({ samples: 2 });
  duplicate.elapsedMs = 80;
  expect((await goalDashboard(root, {}, host)).performance).toBeNull();
  duplicate.elapsedMs = receipts[0]!.elapsedMs!;
  duplicate.cohort = { ...duplicate.cohort!, key: 'c'.repeat(64) };
  expect((await goalDashboard(root, {}, host)).performance).toBeNull();
  receipts.pop();
  receipts[1]!.cohort!.physical = true;
  expect((await goalDashboard(root, {}, host)).performance).toBeNull();
  const boundary = createWorkPermissions();
  boundary.grant({ scope: scope('catalog-task'), capability: 'read', paths: ['.'] });
  const scoped = await goalDashboard(root, { includeStorage: true }, { ...host, boundary });
  expect(scoped.rows).toHaveLength(1);
  expect(scoped.storage).toBeNull();
  expect(scoped.totals.goals).toBe(1);
});

it('distinguishes stale completion and completion whose dependency is withheld', async () => {
  await createGoals(root, [
    goal('prerequisite'),
    {
      ...goal('dependent'),
      dependsOn: ['prerequisite'],
    },
  ]);
  for (const id of ['prerequisite', 'dependent']) {
    await checkpointGoal(root, id, { action: 'start', revision });
    await checkpointGoal(root, id, { action: 'verify', revision, evidence: ['reviewed check'] });
  }
  expect((await goalDashboard(root, { ids: ['dependent'] })).rows[0]).toMatchObject({
    state: 'verified',
    stale: false,
    criteria: ['manual'],
  });
  const scoped = await goalDashboard(
    root,
    {},
    {
      permitted: ({ task }) => Promise.resolve(task === 'dependent'),
    },
  );
  expect(scoped.rows).toHaveLength(1);
  expect(scoped.rows[0]).toMatchObject({
    state: 'unverified',
    stale: false,
    criteria: ['remaining'],
    next: 'resolve-dependencies',
  });
  expect(scoped.totals.verified).toBe(0);
  class ScopedHost {
    private readonly selected = 'dependent';
    permitted({ task }: WorkScope) {
      return Promise.resolve(task === this.selected);
    }
  }
  const selected = await goalDashboard(root, { ids: ['dependent'] }, new ScopedHost());
  expect(selected.rows[0]?.state).toBe('unverified');
  expect(selected.totals.verified).toBe(0);
  let access = true;
  await expect(
    goalDashboard(
      root,
      { ids: ['dependent'] },
      {
        permitted: ({ task }) => Promise.resolve(access || task === 'dependent'),
        budget: () => {
          access = false;
          return undefined;
        },
      },
    ),
  ).rejects.toThrow(/stale|access changed/);
  await put(path, 'export const data = 2;\n');
  const stale = await goalDashboard(root, { ids: ['dependent'] });
  expect(stale.rows[0]).toMatchObject({
    state: 'stale',
    stale: true,
    criteria: ['stale'],
    next: 'revalidate',
  });
  expect(stale.totals.verified).toBe(0);
});

it('does not promote an older passing receipt when the latest kind is invalid or ambiguous', async () => {
  await createGoals(root, [goal('catalog-task')]);
  const current = scope('catalog-task');
  const passed = { scope: current, state: 'verified', checks: 2, failedChecks: 0 } as const;
  const report = await goalDashboard(
    root,
    {},
    {
      receipts: () => [
        { ...passed, kind: 'build', sequence: 1, elapsedMs: 60, storageBytes: 25 },
        { scope: current, state: 'verified', kind: 'build', sequence: 2 },
        { ...passed, kind: 'tests', sequence: 3 },
        { ...passed, kind: 'tests', sequence: 4 },
        { scope: current, state: 'failed', kind: 'tests', sequence: 4, failedChecks: 2 },
        {
          scope: { ...current, revision: 'invalid' },
          state: 'skipped',
          kind: 'device',
          sequence: 5,
        },
        { ...passed, kind: 'device', sequence: 4 },
        { ...passed, kind: 'integration', sequence: 6, elapsedMs: 75 },
      ],
    },
  );
  expect(report.rows[0]).toMatchObject({
    verification: {
      build: 'unavailable',
      tests: 'unavailable',
      device: 'unavailable',
      integration: 'verified',
    },
    elapsedMs: 75,
    storageBytes: null,
  });
});

it('requires an explicit matching project grant for scoped storage reads', async () => {
  await createGoals(root, [goal('catalog-task')]);
  const directory = '.srijika/artifacts/web/dashboard-permission';
  await withArtifactBuild(root, directory, 'web', () =>
    put(directory + '/bundle.js', 'export const ready = true;\n'),
  );
  const permitted: NonNullable<GoalDashboardHost['permitted']> = ({ task }) =>
    Promise.resolve(task === 'catalog-task' || task === 'project-storage');
  const options = { includeStorage: true };
  expect((await goalDashboard(root, options, { permitted })).storage).toBeNull();
  for (const projectScope of [
    scope('project-storage', 'a'.repeat(64)),
    { ...scope('project-storage'), root: home },
    scope('ungranted'),
  ]) {
    expect((await goalDashboard(root, options, { permitted, projectScope })).storage).toBeNull();
  }
  const projectScope = scope('project-storage');
  expect((await goalDashboard(root, options, { permitted, projectScope })).storage).toEqual({
    bytes: 27,
    artifacts: 1,
  });
  const boundary = createWorkPermissions();
  boundary.grant({ scope: scope('catalog-task'), capability: 'read', paths: ['.'] });
  expect(
    (await goalDashboard(root, options, { permitted, projectScope, boundary })).storage,
  ).toBeNull();
});

it('requires mutable evidence to have a revision for continued pages and refreshes on changes', async () => {
  const evidence = await evidenceFixture();
  const receipts = evidence.receipts!;
  const issue = evidence.issue!;
  await expect(goalDashboard(root, { limit: 1 }, { receipts })).rejects.toThrow(
    /evidence revision/,
  );
  await expect(
    goalDashboard(root, { limit: 1, includeIssueReferences: true }, { issue }),
  ).rejects.toThrow(/evidence revision/);
  expect((await goalDashboard(root, { limit: 2 }, { receipts })).nextOffset).toBeNull();
  expect((await goalDashboard(root, { limit: 1 }, { issue })).nextOffset).toBe(1);
  let stamp = '1'.repeat(64);
  const host = { receipts, issue, evidenceRevision: () => stamp };
  const options = { limit: 1, includeIssueReferences: true };
  const first = await goalDashboard(root, options, host);
  const next = { ...options, offset: 1, pageRevision: first.pageRevision };
  expect((await goalDashboard(root, next, host)).rows[0]?.issue?.number).toBe(12);
  stamp = '2'.repeat(64);
  await expect(goalDashboard(root, next, host)).rejects.toThrow(/Dashboard changed/);
});

it('does not let invisible claims change the selected or scoped page stamp', async () => {
  const hiddenPath = 'src/features/secondary/model.logic.ts';
  await put(hiddenPath, 'export const data = 1;\n');
  revision = (await goalSnapshot(root)).revision;
  await createGoals(root, [goal('visible-task'), goal('hidden-task')]);
  for (const id of ['visible-task', 'hidden-task'])
    await checkpointGoal(root, id, { action: 'start', revision });
  const selected = { ids: ['visible-task'] };
  const host: GoalDashboardHost = {
    permitted: ({ task }) => Promise.resolve(task === 'visible-task'),
  };
  const [selectedBefore, scopedBefore] = await Promise.all([
    goalDashboard(root, selected),
    goalDashboard(root, {}, host),
  ]);
  expect(
    await acquireClaim(root, {
      goal: 'hidden-task',
      owner: 'local-reviewer',
      base: revision,
      path: hiddenPath,
    }),
  ).toMatchObject({ acquired: true });
  expect((await goalDashboard(root, selected)).pageRevision).toBe(selectedBefore.pageRevision);
  expect((await goalDashboard(root, {}, host)).pageRevision).toBe(scopedBefore.pageRevision);
  expect(
    await acquireClaim(root, {
      goal: 'visible-task',
      owner: 'local-reviewer',
      base: revision,
      path,
    }),
  ).toMatchObject({ acquired: true });
  const changed = await goalDashboard(root, {}, host);
  expect(changed.pageRevision).not.toBe(scopedBefore.pageRevision);
  expect(changed.rows[0]?.ownership).toMatchObject({ state: 'claimed', paths: 1 });
});

it('measures refresh duration, sampled heap and totals against long local task history', async () => {
  const measure = !!process.env['SRIJIKA_DASHBOARD_BENCHMARK'];
  const goalCount = measure ? 32 : 6;
  const checkpoints = measure ? 7 : 2;
  const fixtures = Array.from({ length: goalCount }, (_, index) => goal('job-' + index));
  await createGoals(root, fixtures);
  for (const row of fixtures) {
    await checkpointGoal(root, row.id, { action: 'start', revision });
    for (let step = 0; step < checkpoints; step++)
      await checkpointGoal(root, row.id, { action: 'checkpoint', revision, step: 'step-' + step });
  }
  const baseline = await goalProgress(root);
  const startHeap = process.memoryUsage().heapUsed;
  const samples: number[] = [];
  let sampledPeak = startHeap,
    bytes = 0;
  const sampler = setInterval(() => {
    sampledPeak = Math.max(sampledPeak, process.memoryUsage().heapUsed);
  }, 5);
  try {
    for (let run = 0; run < (measure ? 5 : 1); run++) {
      const start = performance.now();
      const report = await goalDashboard(root, { limit: 16 });
      samples.push(performance.now() - start);
      expect(report.totals).toEqual(baseline.totals);
      bytes = Buffer.byteLength(JSON.stringify(report));
      expect(bytes).toBeLessThan(8192);
    }
  } finally {
    clearInterval(sampler);
  }
  if (measure) {
    samples.sort((a, b) => a - b);
    console.log({
      goals: goalCount,
      journalEntries: (await goalSnapshot(root)).sequence,
      runs: samples.length,
      medianMs: samples[2],
      maxMs: samples.at(-1),
      startHeap,
      sampledPeak,
      bytes,
    });
  }
}, 90000);
