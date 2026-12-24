import { readFile, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { createWorkPermissions } from '../../packages/developer-engine/src/work-permissions';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  planProjectTasks,
  scheduleProjectTasks,
  type ProjectTask,
  type ScheduleHost,
  type TaskLease,
  type TaskRequest,
} from '../../packages/developer-engine/src/task-scheduler';
import {
  checkpointGoal,
  createGoals,
  goalSnapshot,
  type GoalDefinition,
} from '../../packages/developer-engine/src/project-goals';
import {
  acquireClaim,
  listClaims,
  releaseClaim,
} from '../../packages/developer-engine/src/project-claims';

let home: string, root: string;
const mb = 1024 * 1024;
const resources = { cpu: 1, memoryBytes: 32 * mb, diskBytes: mb };
const capacity = { cpu: 2, memoryBytes: 64 * mb, diskBytes: 2 * mb, concurrency: 2 };
beforeEach(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), 'schedule-')));
  vi.stubEnv('XDG_STATE_HOME', home);
  root = join(home, 'shop');
  await mkdir(join(root, 'src'), { recursive: true });
  await writeFile(join(root, 'src/price.ts'), 'export const price=5;');
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(home, { recursive: true, force: true });
});
async function snapshot(...definitions: (string | (Partial<GoalDefinition> & { id: string }))[]) {
  await createGoals(
    root,
    definitions.map((input) => {
      const row = typeof input === 'string' ? { id: input } : input;
      return { title: row.id, criteria: ['Checks passed'], ...row };
    }),
  );
  return goalSnapshot(root);
}
function task(
  goal: string,
  path = 'src/' + goal + '.ts',
  mode: 'read' | 'write' = 'write',
): ProjectTask {
  return { goal, operation: 'check/' + goal, resources, scopes: [{ path, mode }] };
}
function worker(
  request: TaskRequest,
  overrides: Partial<TaskLease<string>> = {},
): Promise<TaskLease<string>> {
  return Promise.resolve<TaskLease<string>>({
    run: () => Promise.resolve({ ok: true, value: request.task.goal }),
    verify: (result) =>
      Promise.resolve({
        evidence: ['Verified ' + result],
        outputs: request.task.outputs ?? [],
      }),
    stop: () => Promise.resolve(true),
    release: async () => {},
    ...overrides,
  });
}

it('waits for verified prerequisites and generated contracts and coalesces pending aliases', async () => {
  const state = await snapshot('produce', 'mirror', 'read', 'consume', {
    id: 'last',
    dependsOn: ['consume', 'mirror'],
  });
  const producer = {
    ...task('produce'),
    outputs: ['price-api'],
    scopes: [{ mode: 'write' as const, path: 'generated', output: true }],
  };
  const tasks = [
    task('last'),
    task('read', 'Generated/price.ts', 'read'),
    { ...task('consume'), inputs: ['price-api'] },
    producer,
    { ...producer, goal: 'mirror' },
  ];
  const plan = await planProjectTasks(root, state, tasks, capacity);
  expect(plan.tasks[1]?.dependsOn).toEqual(['produce']);
  expect(plan.tasks[2]?.dependsOn).toEqual(['produce']);
  expect(plan.tasks[4]?.duplicateOf).toBe('produce');
  const events: string[] = [];
  const result = await scheduleProjectTasks(root, state, tasks, capacity, {
    progress: (e) => events.push(e.state + '/' + e.goal),
    acquire: (request) => worker(request),
  });
  expect(result.metrics).toMatchObject({ starts: 4, duplicates: 1 });
  expect(result.results.every((row) => row.state === 'verified')).toBe(true);
  expect(events.indexOf('verified/produce')).toBeLessThan(events.indexOf('running/read'));
  expect(events.indexOf('verified/consume')).toBeLessThan(events.indexOf('running/last'));
  expect(events).not.toContain('running/mirror');
  const cycle = [
    { ...producer, inputs: ['page'] },
    { ...task('consume'), inputs: ['price-api'], outputs: ['page'] },
  ];
  await expect(planProjectTasks(root, state, cycle)).rejects.toThrow(/Cyclic/);
  await expect(
    planProjectTasks(root, state, [producer, { ...task('consume'), outputs: ['price-api'] }]),
  ).rejects.toThrow(/same output/);
});

it('keeps independent work moving past a real competing claim and records verified evidence', async () => {
  await writeFile(join(root, 'src/independent.ts'), 'export const tax = 2;');
  const state = await snapshot(
    'other',
    'edit',
    { id: 'dependent', dependsOn: ['edit'] },
    'independent',
  );
  const revision = state.revision;
  await checkpointGoal(root, 'other', { action: 'start', revision });
  const conflict = await acquireClaim(root, {
    base: revision,
    owner: 'reviewer',
    goal: 'other',
    path: 'src/price.ts',
  });
  expect(conflict.acquired).toBe(true);
  const result = await scheduleProjectTasks(
    root,
    state,
    [task('edit', './src/PRICE.ts'), task('dependent'), task('independent')],
    capacity,
    {
      acquire: async (request) => {
        const { goal, scopes } = request.task;
        await checkpointGoal(root, goal, { action: 'start', revision });
        const lease = await acquireClaim(root, {
          goal,
          owner: 'builder',
          path: scopes[0]!.path,
          base: revision,
        });
        if (!lease.acquired) {
          await checkpointGoal(root, goal, { action: 'pause', revision });
          return { blocked: 'claim' };
        }
        return worker(request, {
          run: async () => ({
            ok: true,
            value: await readFile(join(root, lease.claim.path), 'utf8'),
          }),
          verify: (text) =>
            Promise.resolve(
              text.includes('export const tax')
                ? { evidence: ['Checked the tax export'], outputs: [] }
                : null,
            ),
          release: async (outcome) => {
            await releaseClaim(root, lease.claim.id, 'builder');
            if (outcome.state === 'verified')
              await checkpointGoal(root, goal, {
                action: 'verify',
                revision,
                evidence: outcome.proof.evidence,
              });
          },
        });
      },
    },
  );
  expect(result.results).toMatchObject([
    { state: 'blocked', reason: 'claim' },
    { state: 'blocked', reason: 'dependency', blockedOn: 'edit' },
    { state: 'verified' },
  ]);
  expect((await goalSnapshot(root)).goals.find((row) => row.id === 'independent')?.state).toBe(
    'verified',
  );
  expect((await listClaims(root)).claims).toHaveLength(1);
});

it('requires authorization for every alias before starting shared work', async () => {
  const state = await snapshot('first', 'second');
  const tasks = [task('first'), { ...task('first'), goal: 'second' }];
  const boundary = createWorkPermissions();
  boundary.grant({ scope: { root, task: 'first' }, capability: 'write', paths: ['.'] });
  const acquire = vi.fn((request: TaskRequest) => worker(request));
  const report = await scheduleProjectTasks(root, state, tasks, capacity, { boundary, acquire });
  expect(report.results).toMatchObject([
    { reason: 'permission' },
    { duplicateOf: 'first', reason: 'permission' },
  ]);
  expect(acquire).not.toHaveBeenCalled();
  boundary.grant({ scope: { root, task: 'second' }, capability: 'write', paths: ['.'] });
  const allowed = await scheduleProjectTasks(root, state, tasks, capacity, { boundary, acquire });
  expect(allowed.metrics.starts).toBe(1);
});

it('honors all three limits, storage preflight, host denials and unknown capacity', async () => {
  await writeFile(
    join(root, 'srijika.storage.json'),
    JSON.stringify({ version: 1, minFreeBytes: Number.MAX_SAFE_INTEGER }),
  );
  const state = await snapshot('cpu', 'ram', 'disk', 'small', 'denied', {
    id: 'device',
    requires: ['device'],
  });
  const tasks = [
    { ...task('cpu'), resources: { ...resources, cpu: 3 } },
    { ...task('ram'), resources: { ...resources, memoryBytes: 65 * mb } },
    { ...task('disk'), resources: { ...resources, diskBytes: 3 * mb } },
    task('small'),
    task('denied'),
    task('device'),
  ];
  const acquire = vi.fn((request: TaskRequest) => worker(request));
  const result = await scheduleProjectTasks(root, state, tasks, capacity, {
    acquire,
    permitted: (s) => Promise.resolve(s.task !== 'denied'),
  });
  expect(result.results.map((r) => r.reason)).toEqual([
    'capacity',
    'capacity',
    'capacity',
    'preflight',
    'permission',
    'device',
  ]);
  expect(acquire).not.toHaveBeenCalled();
  const fallback = await planProjectTasks(root, state, tasks, {
    cpu: 4,
    concurrency: 4,
    diskBytes: 99 * mb,
  });
  expect(fallback).toMatchObject({ slots: 1, unknown: ['memoryBytes'] });
  await expect(planProjectTasks(root, state, tasks, { concurrency: 0 })).rejects.toThrow(/Invalid/);
  await rm(join(root, 'srijika.storage.json'));
  expect(
    (await scheduleProjectTasks(root, state, [task('small')], capacity, { acquire })).results[0]
      ?.reason,
  ).toBe('revision');
});

it('retries only confirmed stopped attempts, keeps the failure budget and rejects missing evidence', async () => {
  const state = await snapshot(
    'recover',
    'exhaust',
    'incomplete',
    { id: 'child', dependsOn: ['incomplete'] },
    'missing',
  );
  const stops: string[] = [],
    events: string[] = [];
  const result = await scheduleProjectTasks(
    root,
    state,
    [
      task('recover'),
      task('exhaust'),
      { ...task('incomplete'), outputs: ['schema'] },
      task('child'),
      { ...task('missing'), inputs: ['absent'] },
    ],
    { ...capacity, retryLimit: 1, timeoutMs: 30 },
    {
      progress: (e) => events.push(e.state + '/' + e.goal),
      acquire: (q) => {
        if (q.task.goal === 'recover' && q.attempt === 1)
          return worker(q, {
            run: () => new Promise(() => {}),
            stop: () => {
              stops.push(q.task.goal);
              return Promise.resolve(true);
            },
          });
        if (q.task.goal === 'exhaust')
          return worker(q, { run: () => Promise.resolve({ ok: false, retryable: true }) });
        if (q.task.goal === 'incomplete')
          return worker(q, { verify: () => Promise.resolve({ outputs: [], evidence: ['ok'] }) });
        return worker(q);
      },
    },
  );
  expect(stops).toEqual(['recover']);
  expect(events).toContain('retrying/recover');
  expect(result.results).toMatchObject([
    { state: 'verified', attempt: 2 },
    { state: 'failed', attempt: 2 },
    { state: 'failed', reason: 'verification' },
    { state: 'blocked', reason: 'dependency' },
    { state: 'blocked', reason: 'missing-output' },
  ]);
});

it('retains the scope of an unconfirmed worker and cancels active and queued work', async () => {
  const state = await snapshot('lost', 'same', 'free');
  const jobs = [task('lost', 'src/price.ts'), task('same', 'src/PRICE.ts'), task('free')];
  const release = vi.fn(async () => {});
  const result = await scheduleProjectTasks(root, state, jobs, capacity, {
    acquire: (q) =>
      q.task.goal === 'lost'
        ? worker(q, {
            run: () => Promise.reject(new Error('disconnected')),
            stop: () => Promise.resolve(false),
            release,
          })
        : worker(q),
  });
  expect(release).not.toHaveBeenCalled();
  expect(result.retained).toEqual(['lost']);
  expect(result.results).toMatchObject([
    { state: 'lost' },
    { reason: 'held-resources' },
    { state: 'verified' },
  ]);
  const controller = new AbortController();
  const stop = vi.fn(() => Promise.resolve(true));
  const cancelled = await scheduleProjectTasks(
    root,
    state,
    jobs,
    {},
    {
      signal: controller.signal,
      acquire: (q) =>
        worker(q, {
          run: async () => {
            controller.abort();
            return new Promise(() => {});
          },
          stop,
          release,
        }),
    },
  );
  expect(stop).toHaveBeenCalledOnce();
  expect(release).toHaveBeenCalledOnce();
  expect(cancelled.results.every((r) => r.state === 'cancelled')).toBe(true);
  expect(cancelled.metrics.starts).toBe(1);
});

it('measures the same verified workload serially and within bounded parallel slots', async () => {
  const ids = ['one', 'two', 'three', 'four', 'five', 'six', 'copy'];
  const state = await snapshot(...ids);
  const tasks = ids.map((id) => ({
    ...task(id, 'src/price.ts', 'read'),
    operation: id === 'copy' ? 'check/one' : 'check/' + id,
  }));
  async function run(concurrency: number) {
    const started: string[] = [];
    const host: ScheduleHost<string> = {
      acquire: (q) =>
        worker(q, {
          run: async () => {
            started.push(q.task.operation);
            await delay(50);
            return { ok: true, value: q.task.operation };
          },
        }),
    };
    const result = await scheduleProjectTasks(
      root,
      state,
      tasks,
      { ...capacity, concurrency },
      host,
    );
    expect(result.results.every((r) => r.state === 'verified')).toBe(true);
    const duplicateStarts = started.length - new Set(started).size;
    expect(duplicateStarts).toBe(0);
    expect(result.metrics.starts).toBe(6);
    return { ...result.metrics, duplicateStarts };
  }
  const serial = await run(1),
    parallel = await run(4);
  expect(serial.peak).toEqual({ ...resources, concurrency: 1 });
  expect(parallel.peak).toEqual(capacity);
  if (process.env['SRIJIKA_SCHEDULE_BENCHMARK']) console.info({ serial, parallel });
});
