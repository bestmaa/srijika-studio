import { digest } from './backend/impact.js';
import { claimProject, claimScope, overlap, type Scope } from './claim-scope.js';
import { allowedGoal, parseGoal, type ProjectGoal } from './goal-model.js';

export interface TaskResources {
  cpu: number;
  memoryBytes: number;
  diskBytes: number;
}
export interface ScheduleLimits extends Partial<TaskResources> {
  concurrency?: number;
  timeoutMs?: number;
  retryLimit?: number;
}
export interface ProjectTask {
  goal: string;
  /** Reviewed implementation and inputs. Equal keys may share one execution. */
  operation: string;
  scopes: readonly { path: string; mode: 'read' | 'write'; output?: boolean; symbol?: string }[];
  inputs?: readonly string[];
  outputs?: readonly string[];
  resources: TaskResources;
}
export interface ScheduleSnapshot {
  revision: string;
  goals: readonly ProjectGoal[];
}

export const dimensions = ['cpu', 'memoryBytes', 'diskBytes'] as const;
const positive = (value: number, min: number, max = Number.MAX_SAFE_INTEGER) =>
  Number.isSafeInteger(value) && value >= min && value <= max;
const isList = (value: unknown): boolean => Array.isArray(value);
const invalid =
  'Invalid task schedule. Check goals, operations, contracts, scopes and resource limits.';

function validate(limits: ScheduleLimits) {
  for (const key of dimensions) {
    const value = limits[key];
    if (value !== undefined && !positive(value, key === 'diskBytes' ? 0 : 1))
      throw new Error(invalid);
  }
  const { concurrency = 1, timeoutMs = 300000, retryLimit = 10 } = limits;
  if (
    !positive(concurrency, 1, 32) ||
    !positive(timeoutMs, 1, 86400000) ||
    !positive(retryLimit, 0, 10)
  )
    throw new Error(invalid);
  const unknown = dimensions.filter((k) => limits[k] === undefined);
  return { slots: unknown.length ? 1 : concurrency, unknown, timeoutMs, retryLimit };
}

type BoundScope = { scope: Scope; write: boolean };
export interface Work {
  goal: ProjectGoal;
  task: ProjectTask;
  scopes: BoundScope[];
  after: Set<string>;
  conflicts: Set<string>;
  aliases: ProjectGoal[];
  missing: boolean;
}

function identity(work: Work) {
  const { goal, task, scopes } = work;
  const sorted = (list: readonly string[] = []) => [...list].sort();
  return digest(
    JSON.stringify([
      task.operation,
      goal.revision,
      goal.state,
      goal.criteria,
      sorted(goal.dependsOn),
      sorted(goal.requires),
      goal.steps,
      goal.failures,
      goal.retries,
      sorted(task.inputs),
      sorted(task.outputs),
      dimensions.map((k) => task.resources[k]),
      scopes
        .map(({ scope, write }) =>
          JSON.stringify([scope.path, scope.targets, scope.generated, write]),
        )
        .sort(),
    ]),
  );
}

function link(left: Work, right: Work) {
  for (const a of left.scopes)
    for (const b of right.scopes) {
      if (!(a.write || b.write) || !overlap(a.scope, b.scope)) continue;
      left.conflicts.add(right.goal.id);
      right.conflicts.add(left.goal.id);
      if (a.write && a.scope.generated && !b.write) right.after.add(left.goal.id);
      if (b.write && b.scope.generated && !a.write) left.after.add(right.goal.id);
    }
}

export async function prepareSchedule(
  root: string,
  snapshot: ScheduleSnapshot,
  requested: readonly ProjectTask[],
  limits: ScheduleLimits,
) {
  const config = validate(limits);
  if (
    !requested.length ||
    requested.length > 64 ||
    snapshot.goals.length > 256 ||
    !/^[0-9a-f]{64}$/.test(snapshot.revision)
  )
    throw new Error(invalid);
  const revision = snapshot.revision;
  const reviewed = structuredClone(requested);
  const project = await claimProject(root);
  const goals = new Map<string, ProjectGoal>();
  for (const value of snapshot.goals) {
    const goal = parseGoal(value);
    if (goals.has(goal.id) || !allowedGoal(goal, project.policy)) throw new Error(invalid);
    goals.set(goal.id, goal);
  }
  const label = (s: string) =>
    typeof s === 'string' &&
    /^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,127}$/.test(s) &&
    project.policy.allowsText(s);
  const names = new Map<string, string>(),
    keys = new Map<string, Work>(),
    tasks = new Map<string, Work>();
  const producers = new Map<string, string>();
  for (const task of reviewed) {
    const goal = goals.get(task.goal);
    if (
      !goal ||
      names.has(goal.id) ||
      !label(task.operation) ||
      !isList(task.scopes) ||
      !task.scopes.length ||
      task.scopes.length > 8 ||
      !task.resources ||
      !dimensions.every((k) =>
        positive(
          task.resources[k],
          k === 'diskBytes' ? 0 : 1,
          Math.floor(Number.MAX_SAFE_INTEGER / 32),
        ),
      )
    )
      throw new Error(invalid);
    for (const names of [task.inputs ?? [], task.outputs ?? []]) {
      if (
        !Array.isArray(names) ||
        names.length > 32 ||
        new Set(names).size !== names.length ||
        !names.every(label)
      )
        throw new Error(invalid);
    }
    const scopes: BoundScope[] = [];
    for (const s of task.scopes) {
      if (
        !s ||
        typeof s.path !== 'string' ||
        s.path.length > 1024 ||
        !['read', 'write'].includes(s.mode) ||
        (s.output !== undefined && typeof s.output !== 'boolean')
      )
        throw new Error(invalid);
      const scope = await claimScope(project, s.path, s.output ?? false, s.symbol);
      scopes.push({ scope, write: s.mode === 'write' });
    }
    const work: Work = {
      goal,
      task,
      scopes,
      after: new Set(),
      conflicts: new Set(),
      aliases: [],
      missing: false,
    };
    const key = identity(work);
    const original = keys.get(key);
    if (original) {
      original.aliases.push(goal);
      names.set(goal.id, original.goal.id);
      continue;
    }
    keys.set(key, work);
    names.set(goal.id, goal.id);
    tasks.set(goal.id, work);
    for (const output of task.outputs ?? []) {
      if (producers.has(output))
        throw new Error('Multiple tasks declare the same output contract.');
      producers.set(output, goal.id);
    }
  }

  const ordered = [...tasks.values()];
  for (const [i, work] of ordered.entries()) {
    for (const id of work.goal.dependsOn) work.after.add(names.get(id) ?? id);
    for (const input of work.task.inputs ?? []) {
      const producer = producers.get(input);
      if (!producer) work.missing = true;
      else work.after.add(producer);
    }
    for (const prior of ordered.slice(0, i)) link(prior, work);
  }
  const done = new Set<string>(),
    active = new Set<string>();
  function visit(id: string) {
    if (done.has(id)) return;
    if (active.has(id))
      throw new Error('Cyclic task dependency. Review prerequisites and output contracts.');
    active.add(id);
    tasks.get(id)?.after.forEach(visit);
    active.delete(id);
    done.add(id);
  }
  tasks.forEach((_, id) => visit(id));
  return { project, config, goals, tasks, names, revision };
}

export async function planProjectTasks(
  root: string,
  snapshot: ScheduleSnapshot,
  requested: readonly ProjectTask[],
  limits: ScheduleLimits = {},
) {
  const { config, tasks, names, revision } = await prepareSchedule(
    root,
    snapshot,
    requested,
    limits,
  );
  return {
    version: 1 as const,
    revision,
    ...config,
    tasks: [...names].map(([goal, id]) => {
      const task = tasks.get(id)!;
      return {
        goal,
        ...(goal !== id && { duplicateOf: id }),
        dependsOn: [...task.after],
        conflicts: [...task.conflicts],
        missingOutput: task.missing,
        resources: task.task.resources,
      };
    }),
  };
}
