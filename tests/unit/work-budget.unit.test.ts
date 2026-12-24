import { mkdtemp, realpath, mkdir, rm, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, it, expect, vi } from 'vitest';
import {
  WorkBudget,
  type WorkUsage,
  type BudgetDecision,
} from '../../packages/developer-engine/src/work-budget';
import { budgetedScheduleHost } from '../../packages/developer-engine/src/budgeted-schedule';
import { createGoals, goalSnapshot } from '../../packages/developer-engine/src/project-goals';
import {
  scheduleProjectTasks,
  type ScheduleHost,
  type TaskRequest,
} from '../../packages/developer-engine/src/task-scheduler';
import { createWorkPermissions } from '../../packages/developer-engine/src/work-permissions';

let root: string, home: string;
const revision = 'a'.repeat(64);
const quote = { durationMs: 100, tokens: 55, costMicros: 30, priceSource: 'quote' } as const;
const receipt = { durationMs: 65, tokens: 45, costMicros: 20, priceSource: 'receipt' } as const;
const scope = (task = 'inspect') => ({ root, revision, task });
const id = (decision: BudgetDecision) => {
  if (!decision.allowed) throw new Error('Unexpected denial');
  return decision.id;
};
function managed(project = { durationMs: 300, tokens: 120, costMicros: 75 }) {
  return new WorkBudget({
    root,
    revision,
    enforcement: 'managed',
    project,
    tasks: { inspect: { tokens: 60 } },
  });
}
beforeEach(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), 'work-budget-')));
  vi.stubEnv('XDG_STATE_HOME', home);
  root = join(home, 'store');
  await mkdir(root);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(home, { recursive: true, force: true });
});

it('reserves concurrent project and task capacity before work and refunds only unused bounds', async () => {
  const budget = managed();
  const attempts = await Promise.all(
    ['inspect', 'inspect', 'price', 'catalog'].map(async (task) => {
      await Promise.resolve();
      return budget.reserve(scope(task), quote);
    }),
  );
  expect(attempts.map((row) => row.allowed)).toEqual([true, false, true, false]);
  const one = id(attempts[0]!),
    two = id(attempts[2]!);
  expect(budget.snapshot('inspect').remaining).toEqual({
    durationMs: 100,
    tokens: 5,
    costMicros: 15,
  });
  expect(budget.snapshot('price').project.reserved).toEqual({
    durationMs: 200,
    tokens: 110,
    costMicros: 60,
  });
  budget.start(one);
  expect(() => budget.cancel(one)).toThrow();
  budget.cancel(two);
  expect(() => budget.start(two)).toThrow();
  budget.settle(one, receipt);
  expect(() => budget.settle(one, receipt)).toThrow();
  expect(budget.snapshot('inspect')).toMatchObject({
    receipts: 1,
    remaining: { tokens: 15, durationMs: 235, costMicros: 55 },
    measured: { durationMs: 65, tokens: 45, costMicros: 20 },
    estimated: { durationMs: 100, tokens: 55, costMicros: 30 },
    measuredSources: ['receipt'],
    estimatedSources: ['quote'],
  });
});

it('uses absolute approved ceilings across calls and leaves a decline uncharged', () => {
  const budget = managed();
  const expensive = { ...quote, tokens: 65, costMicros: 80 };
  expect(budget.reserve(scope(), expensive)).toMatchObject({
    allowed: false,
    reason: 'approval-required',
    unit: 'tokens',
  });
  expect(budget.snapshot('inspect').reserved.tokens).toBe(0);
  const adjustment = { project: { costMicros: 105 }, task: { tokens: 115 } };
  budget.approve(scope(), adjustment);
  const first = id(budget.reserve(scope(), expensive));
  budget.start(first);
  budget.settle(first, { ...receipt, costMicros: 75 });
  budget.approve(scope(), adjustment);
  const next = id(budget.reserve(scope(), quote));
  expect(budget.snapshot('inspect').remaining).toEqual({
    durationMs: 135,
    tokens: 15,
    costMicros: 0,
  });
  expect(budget.reserve(scope('price'), { ...quote, tokens: 1 })).toMatchObject({
    reason: 'approval-required',
    unit: 'costMicros',
  });
  budget.cancel(next);
  expect(() =>
    budget.approve(scope(), { project: { costMicros: 300 }, task: { tokens: 25 } }),
  ).toThrow();
  expect(budget.snapshot('inspect').remaining.costMicros).toBe(30);
});

it('pauses on missing price or incomplete receipt and reconciles only unknown counters', () => {
  const budget = managed();
  expect(budget.reserve(scope(), { durationMs: 10, tokens: 2, costMicros: 0 })).toMatchObject({
    reason: 'unknown',
    unit: 'costMicros',
  });
  expect(budget.reserve(scope(), { ...quote, costMicros: null })).toMatchObject({
    reason: 'unknown',
  });
  const first = id(budget.reserve(scope(), quote));
  const second = id(budget.reserve(scope('other'), quote));
  budget.start(first);
  budget.settle(first, { durationMs: 5, tokens: 20 });
  const state = budget.snapshot('other');
  expect(state.project.measured.costMicros).toBeNull();
  expect(state.unknown).toEqual(['costMicros']);
  expect(state.remaining.costMicros).toBe(0);
  expect(() => budget.start(second)).toThrow();
  budget.cancel(second);
  expect(budget.reserve(scope('other'), quote)).toMatchObject({ reason: 'unknown' });
  expect(() => budget.reconcile(first, receipt)).toThrow();
  budget.reconcile(first, { costMicros: 32, priceSource: 'receipt' });
  expect(budget.snapshot('inspect').remaining.costMicros).toBe(43);
  const next = id(budget.reserve(scope('other'), quote));
  budget.start(next);
  budget.settle(next, {});
  expect(budget.snapshot('other').measured).toEqual({
    durationMs: null,
    tokens: null,
    costMicros: null,
  });
});

it('rejects stale scopes, unbounded settings, unsupported clients and conflicting shared allowances', async () => {
  const unsupported = new WorkBudget({ root, revision });
  expect(unsupported.snapshot('inspect').enforcement).toBe('unsupported');
  expect(unsupported.reserve(scope(), quote)).toEqual({ allowed: false, reason: 'unsupported' });
  const budget = managed();
  for (const tokens of [-1, 1.2, Infinity, Number.MAX_SAFE_INTEGER + 1])
    expect(() => budget.reserve(scope(), { tokens })).toThrow();
  expect(() => budget.reserve(scope(), { ...quote, priceSource: 'free' })).toThrow();
  expect(() => managed({ durationMs: -1, costMicros: 0, tokens: 1 })).toThrow();
  expect(budget.reserve(scope('other'), quote, ['inspect'])).toMatchObject({
    reason: 'shared-limit',
  });
  for (const stale of [
    { ...scope(), root: home },
    { ...scope(), revision: 'old' },
  ]) {
    expect(budget.reserve(stale, quote)).toEqual({ allowed: false, reason: 'scope' });
    expect(() => budget.approve(stale, { project: { tokens: 500 } })).toThrow();
  }
  const token = id(budget.reserve(scope(), quote));
  await rename(root, join(home, 'previous'));
  await mkdir(root);
  expect(budget.reserve(scope(), quote)).toEqual({ allowed: false, reason: 'scope' });
  expect(() => budget.start(token)).toThrow();
});

it('honors individual duration caps, independently reports overruns and handles free work', () => {
  const budget = new WorkBudget({
    root,
    revision,
    enforcement: 'managed',
    tasks: { inspect: { durationMs: 100 } },
  });
  const first = id(budget.reserve(scope(), { durationMs: 10 }));
  const next = id(budget.reserve(scope(), { durationMs: 70 }));
  budget.start(first);
  budget.settle(first, { durationMs: 110, costMicros: 0, priceSource: 'free' });
  expect(() => budget.start(next)).toThrow();
  budget.cancel(next);
  expect(budget.reserve(scope(), { durationMs: 1 })).toMatchObject({
    reason: 'approval-required',
    unit: 'durationMs',
  });
  expect(budget.snapshot('inspect')).toMatchObject({
    remaining: { durationMs: 0 },
    measured: { durationMs: 110, costMicros: 0, tokens: null },
    estimated: { costMicros: null },
  });
  expect(budget.snapshot('other').remaining).toEqual({});
});

it('preserves grants, settles failed attempts, blocks a retry, and releases claim denials', async () => {
  const names = ['inspect', 'blocked', 'denied', 'independent'];
  await createGoals(
    root,
    names.map((id) => ({ id, title: id, criteria: ['passes'] })),
  );
  const state = await goalSnapshot(root);
  const budget = new WorkBudget({
    root,
    revision: state.revision,
    enforcement: 'managed',
    project: { costMicros: 100 },
    tasks: { inspect: { costMicros: 40 } },
  });
  const boundary = createWorkPermissions();
  for (const task of names.slice(0, 3))
    boundary.grant({ scope: { root, task }, capability: 'write', paths: ['.'] });
  const starts: string[] = [];
  const host: ScheduleHost<string> = {
    boundary,
    acquire: (request: TaskRequest) => {
      if (request.task.goal === 'blocked') return Promise.resolve({ blocked: 'claim' as const });
      return Promise.resolve({
        run: () => {
          starts.push(request.task.goal);
          return Promise.resolve({ ok: false as const, retryable: true });
        },
        verify: () => Promise.resolve(null),
        stop: () => Promise.resolve(true),
        release: () => Promise.resolve(),
      });
    },
  };
  const denied = vi.fn();
  const wrapped = budgetedScheduleHost(host, budget, {
    estimate: (q) => (q.task.goal === 'denied' ? { ...quote, costMicros: 500 } : quote),
    receipt: () => receipt,
    denied,
  });
  const tasks = names.map((goal) => ({
    goal,
    operation: goal,
    resources: { cpu: 1, diskBytes: 0, memoryBytes: 1 },
    scopes: [{ path: goal, mode: 'read' as const }],
  }));
  const result = await scheduleProjectTasks(root, state, tasks, {}, wrapped);
  expect(starts).toEqual(['inspect']);
  expect(result.results.map((row) => row.reason)).toEqual([
    'budget',
    'claim',
    'budget',
    'permission',
  ]);
  expect(denied).toHaveBeenCalledTimes(2);
  expect(budget.snapshot('inspect').project).toMatchObject({
    receipts: 1,
    measured: { costMicros: 20 },
    reserved: { costMicros: 0 },
  });
});

it('keeps interrupted work chargeable until a missing receipt is reconciled', async () => {
  const controller = new AbortController();
  await createGoals(root, [{ id: 'inspect', title: 'inspect', criteria: ['checked'] }]);
  const state = await goalSnapshot(root);
  const budget = new WorkBudget({
    root,
    revision: state.revision,
    enforcement: 'managed',
    project: { costMicros: 80 },
  });
  let reservation = '';
  const host = budgetedScheduleHost<string>(
    {
      signal: controller.signal,
      acquire: () =>
        Promise.resolve({
          run: () => {
            controller.abort();
            return new Promise(() => {});
          },
          verify: () => Promise.resolve(null),
          stop: () => Promise.resolve(true),
          release: () => Promise.resolve(),
        }),
    },
    budget,
    {
      estimate: () => quote,
      reserved: (_, token) => {
        reservation = token;
      },
      receipt: () => Promise.reject(new Error('late receipt')),
    },
  );
  const report = await scheduleProjectTasks(
    root,
    state,
    [
      {
        goal: 'inspect',
        operation: 'inspect',
        scopes: [{ path: 'src', mode: 'read' }],
        resources: { cpu: 1, memoryBytes: 1, diskBytes: 0 },
      },
    ],
    {},
    host,
  );
  expect(report.results[0]?.state).toBe('cancelled');
  expect(budget.snapshot('inspect')).toMatchObject({
    receipts: 1,
    measured: { costMicros: null },
    remaining: { costMicros: 0 },
  });
  expect(() => budget.cancel(reservation)).toThrow();
  budget.reconcile(reservation, receipt);
  expect(budget.snapshot('inspect').remaining).toEqual({ costMicros: 60 });
});

it('reconciles synthetic receipts exactly and measures a complete budget check', () => {
  const budget = new WorkBudget({
    root,
    revision,
    enforcement: 'managed',
    project: { durationMs: 100000, tokens: 50000, costMicros: 50000 },
  });
  for (let i = 0; i < 100; i++) {
    const task = i % 2 ? 'second' : 'first';
    const token = id(budget.reserve(scope(task), quote));
    budget.start(token);
    const observed: WorkUsage =
      i % 2 ? receipt : { durationMs: 83, tokens: 31, costMicros: 24, priceSource: 'receipt' };
    budget.settle(token, observed);
  }
  const snapshot = budget.snapshot('first');
  expect(snapshot.project).toMatchObject({
    receipts: 100,
    measured: { durationMs: 7400, tokens: 3800, costMicros: 2200 },
    estimated: { durationMs: 10000, tokens: 5500, costMicros: 3000 },
  });
  expect(snapshot.measured).toEqual({ durationMs: 4150, tokens: 1550, costMicros: 1200 });
  const before = performance.now();
  for (let i = 0; i < 1000; i++) {
    const reservation = id(budget.reserve(scope(), quote));
    budget.cancel(reservation);
  }
  const elapsedMs = performance.now() - before;
  expect(budget.snapshot('first')).toEqual(snapshot);
  if (process.env['SRIJIKA_BUDGET_BENCHMARK'])
    console.info({ checks: 1000, elapsedMs, microsecondsPerCheck: elapsedMs });
});
