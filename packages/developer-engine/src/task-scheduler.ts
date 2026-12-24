import { storagePreflight } from './artifact-preflight.js';
import { projectIdentity } from './artifact-store.js';
import { disclosurePolicy } from './disclosure.js';
import { buildInputs } from './workspace-build-plan.js';
import {
  dimensions,
  prepareSchedule,
  type Work,
  type ProjectTask,
  type TaskResources,
  type ScheduleLimits,
  type ScheduleSnapshot,
} from './schedule-plan.js';
import {
  executeAttempt,
  type ScheduleHost,
  type TaskProgress,
  type TaskLease,
  type TaskOutcome,
} from './schedule-worker.js';
export {
  planProjectTasks,
  type ProjectTask,
  type TaskResources,
  type ScheduleLimits,
  type ScheduleSnapshot,
} from './schedule-plan.js';
export type * from './schedule-worker.js';

const zero = (): TaskResources => ({ cpu: 0, memoryBytes: 0, diskBytes: 0 });
type Final = TaskProgress & { duplicateOf?: string };
type Attempt<T> = {
  lease: TaskLease<T>;
  result: Promise<{ id: string; outcome: TaskOutcome | null }>;
};

async function permitted<T>(
  host: ScheduleHost<T>,
  root: string,
  task: string,
  revision: string,
  capability: 'read' | 'write',
) {
  const scope = { root, task, revision };
  if (host.permitted && !(await host.permitted(scope, capability))) return false;
  if (!host.boundary) return true;
  return (
    await host.boundary.check({ scope, capability, action: 'goals.' + capability, paths: ['.'] })
  ).allowed;
}

async function prerequisites<T>(work: Work, root: string, revision: string, host: ScheduleHost<T>) {
  for (const row of [work.goal, ...work.aliases]) {
    if (row.revision !== revision) return 'revision';
    if (row.failures > row.retries) return 'retries';
    if (row.state !== 'queued' && row.state !== 'failed') return row.blockedBy[0] ?? row.state;
    if (!(await permitted(host, root, row.id, revision, 'write'))) return 'permission';
    for (const requirement of row.requires)
      if (!host.ready || !(await host.ready(requirement, structuredClone(row)))) return requirement;
  }
}

/** Run a bounded snapshot. Only the host can grant, perform and verify an attempt. */
export async function scheduleProjectTasks<T>(
  start: string,
  snapshot: ScheduleSnapshot,
  tasks: readonly ProjectTask[],
  capacity: ScheduleLimits,
  host: ScheduleHost<T>,
) {
  const started = performance.now();
  const limits = { ...capacity };
  const {
    project,
    goals,
    tasks: all,
    names,
    revision,
    config,
  } = await prepareSchedule(start, snapshot, tasks, limits);
  const { slots, timeoutMs } = config;
  const root = project.fs.root;
  const pending = new Map(all),
    running = new Map<string, Attempt<T>>(),
    held = new Set<string>();
  const done = new Map<string, Final>(),
    attempts = new Map<string, number>();
  const signal = host.signal ?? new AbortController().signal;
  const reserved = zero(),
    peak = { ...zero(), concurrency: 0 };
  let busyMs = 0,
    last = started,
    starts = 0;
  function measure() {
    const now = performance.now();
    busyMs += (now - last) * running.size;
    last = now;
  }
  function progress(event: TaskProgress) {
    try {
      host.progress?.({ ...event });
    } catch {
      /* Observers cannot cancel an admitted worker. */
    }
  }
  function finish(id: string, state: Final['state'], reason?: string, blockedOn?: string) {
    pending.delete(id);
    const row = {
      goal: id,
      state,
      attempt: attempts.get(id) ?? 0,
      ...(reason && { reason }),
      ...(blockedOn && { blockedOn }),
    };
    done.set(id, row);
    progress(row);
  }
  function fits(task: ProjectTask) {
    return dimensions.every(
      (key) => reserved[key] + task.resources[key] <= (limits[key] ?? Number.MAX_SAFE_INTEGER),
    );
  }
  function reserve(id: string, task: ProjectTask, sign: 1 | -1) {
    if (sign === 1) held.add(id);
    else held.delete(id);
    for (const key of dimensions) {
      reserved[key] += sign * task.resources[key];
      peak[key] = Math.max(peak[key], reserved[key]);
    }
    peak.concurrency = Math.max(peak.concurrency, held.size);
  }
  async function current() {
    return (
      (await projectIdentity(project.fs)) === project.checkout &&
      (await disclosurePolicy(root)).revision === project.policy.revision &&
      (await buildInputs(project.fs)).revision === revision
    );
  }
  async function admit(id: string, work: Work) {
    const reason = await prerequisites(work, root, revision, host).catch(() => 'permission');
    if (reason) return finish(id, 'blocked', reason);
    if (!(await current().catch(() => false))) return finish(id, 'blocked', 'revision');
    const { task, goal, aliases } = work;
    const attempt = (attempts.get(id) ?? 0) + 1;
    try {
      await storagePreflight(root, reserved.diskBytes + task.resources.diskBytes);
    } catch {
      return finish(id, 'blocked', 'preflight');
    }
    if (signal.aborted) return finish(id, 'cancelled');
    const next = { ...reserved };
    for (const key of dimensions) next[key] += task.resources[key];
    const request = {
      root,
      attempt,
      timeoutMs,
      signal,
      task,
      goals: [goal, ...aliases],
      reserved: next,
    };
    let lease;
    try {
      lease = await host.acquire({
        ...request,
        task: structuredClone(task),
        goals: structuredClone(request.goals),
        reserved: { ...next },
      });
    } catch {
      return finish(id, 'blocked', 'admission');
    }
    if ('blocked' in lease) return finish(id, 'blocked', lease.blocked);
    pending.delete(id);
    reserve(id, task, 1);
    attempts.set(id, attempt);
    starts++;
    measure();
    progress({ goal: id, state: 'running', attempt });
    const result = executeAttempt(lease, request, project.policy).then((outcome) => ({
      id,
      outcome,
    }));
    running.set(id, { lease, result });
  }
  async function settle(id: string, outcome: TaskOutcome | null) {
    measure();
    const { lease } = running.get(id)!;
    running.delete(id);
    const work = all.get(id)!;
    if (!outcome) return finish(id, 'lost', 'termination');
    if (outcome.state === 'verified' && !(await current().catch(() => false))) {
      outcome = { state: 'failed', reason: 'verification', retryable: false };
    }
    if (signal.aborted) outcome = { state: 'cancelled' };
    try {
      await lease.release(structuredClone(outcome));
    } catch {
      return finish(id, 'lost', 'release');
    }
    reserve(id, work.task, -1);
    if (outcome.state !== 'failed') return finish(id, outcome.state);
    const attempt = attempts.get(id)!;
    if (
      !signal.aborted &&
      outcome.retryable &&
      attempt <= Math.min(config.retryLimit, work.goal.retries - work.goal.failures)
    ) {
      pending.set(id, work);
      progress({ goal: id, state: 'retrying', attempt, reason: outcome.reason });
    } else finish(id, 'failed', outcome.reason);
  }

  while (pending.size || running.size) {
    const before = pending.size;
    for (const [id, work] of pending) {
      if (signal.aborted) {
        finish(id, 'cancelled');
        continue;
      }
      if (work.missing) {
        finish(id, 'blocked', 'missing-output');
        continue;
      }
      let waiting = false;
      for (const parent of work.after) {
        if (running.has(parent) || pending.has(parent)) {
          waiting = true;
          continue;
        }
        if (done.get(parent)?.state === 'verified') continue;
        const prior = goals.get(parent);
        if (
          !all.has(parent) &&
          prior?.state === 'verified' &&
          prior.revision === revision &&
          (await permitted(host, root, parent, revision, 'read').catch(() => false))
        )
          continue;
        finish(id, 'blocked', 'dependency', parent);
        waiting = true;
        break;
      }
      if (waiting) continue;
      const excess = dimensions.find((key) => work.task.resources[key] > (limits[key] ?? Infinity));
      if (excess) {
        finish(id, 'blocked', 'capacity', excess);
        continue;
      }
      if ([...work.conflicts].some((target) => held.has(target))) continue;
      if (held.size < slots && fits(work.task)) await admit(id, work);
    }
    if (running.size) {
      const { id, outcome } = await Promise.race([...running.values()].map((row) => row.result));
      await settle(id, outcome);
    } else if (pending.size === before) {
      for (const [id, work] of pending)
        if (![...work.after].some((dep) => pending.has(dep)))
          finish(id, 'blocked', 'held-resources');
    }
  }
  const elapsedMs = performance.now() - started;
  return {
    version: 1 as const,
    revision,
    slots,
    unknown: config.unknown,
    metrics: {
      starts,
      duplicates: names.size - all.size,
      peak,
      elapsedMs,
      idleSlotMs: Math.max(0, slots * elapsedMs - busyMs),
    },
    retained: [...held],
    results: [...names].map(([goal, id]) => {
      const row = done.get(id)!;
      return goal === id ? row : { ...row, goal, duplicateOf: id, attempt: 0 };
    }),
  };
}
