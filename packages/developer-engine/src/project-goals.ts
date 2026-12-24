import { SrijikaProjectFileSystem as FS } from './project-filesystem.js';
import { projectIdentity } from './artifact-store.js';
import { buildInputs } from './workspace-build-plan.js';
import { disclosurePolicy } from './disclosure.js';
import {
  buildGoalProgress,
  type GoalProgressHost,
  type GoalProgressQuery,
} from './goal-progress.js';
import { readJournal, recordCheckpoint } from './work-journal.js';
import {
  graphFor,
  newGoal,
  parseGoal,
  allowedGoal,
  type ProjectGoal,
  type GoalChange,
  type GoalHost,
  type GoalDefinition,
  type GoalIssue,
  type GoalBlocker,
} from './goal-model.js';
export type * from './goal-model.js';
export type { GoalProgressHost, GoalProgressQuery } from './goal-progress.js';

async function open(root: string) {
  const fs = await FS.open(root);
  const project = await projectIdentity(fs);
  const [base, { revision }, policy] = await Promise.all([
    readJournal(fs),
    buildInputs(fs),
    disclosurePolicy(root),
  ]);
  const goals = graphFor(base.changes);
  return { fs, goals, revision, policy, base, project };
}
type Store = Awaited<ReturnType<typeof open>>;

async function permitted(store: Store, id: string, host: GoalHost, mode: 'read' | 'write') {
  const scope = { root: store.fs.root, task: id, revision: store.revision };
  if (host.permitted && !(await host.permitted(scope, mode))) return false;
  if (!host.boundary) return true;
  const decision = await host.boundary.check({
    scope,
    capability: mode,
    action: 'goals.' + mode,
    paths: ['.'],
  });
  return decision.allowed;
}

async function commit(store: Store, changes: ProjectGoal[], host: GoalHost) {
  const { fs, revision, policy, base, project } = store;
  if (
    (await projectIdentity(fs)) !== project ||
    (await buildInputs(fs)).revision !== revision ||
    (await disclosurePolicy(fs.root)).revision !== policy.revision
  )
    throw new Error('Project changed. Read the latest goal status.');
  for (const row of changes) {
    parseGoal(row);
    if (!allowedGoal(row, policy) || !(await permitted(store, row.id, host, 'write')))
      throw new Error('Goal update denied.');
  }
  const persist = async (index: number): Promise<void> => {
    const row = changes[index];
    if (!row || !host.boundary) return recordCheckpoint(fs, base, changes);
    const scope = { root: fs.root, task: row.id, revision };
    await host.boundary.execute(
      { scope, capability: 'write', action: 'goals.write', paths: ['.'] },
      () => persist(index + 1),
    );
  };
  await persist(0);
}

async function visibleGoals(store: Store, host: GoalHost) {
  const goals: ProjectGoal[] = [];
  for (const row of store.goals.values()) {
    if (allowedGoal(row, store.policy) && (await permitted(store, row.id, host, 'read')))
      goals.push(row);
  }
  return goals;
}

export async function goalSnapshot(root: string, host: GoalHost = {}) {
  const store = await open(root);
  const goals = await visibleGoals(store, host);
  return {
    version: 1 as const,
    revision: store.revision,
    sequence: store.base.sequence,
    goals,
    withheld: store.goals.size - goals.length,
  };
}

export async function goalProgress(
  root: string,
  query: GoalProgressQuery = {},
  host: GoalProgressHost = {},
) {
  const store = await open(root);
  const goals = await visibleGoals(store, host);
  const visible = new Set(goals.map((g) => g.id));
  const verified = new Map<string, string>();
  // graphFor has already validated each journal record. Keep only accessible revision pointers.
  for (const row of store.base.changes as ProjectGoal[]) {
    if (row.state === 'verified' && visible.has(row.id) && allowedGoal(row, store.policy))
      verified.set(row.id, row.revision);
  }
  return buildGoalProgress(store.fs.root, store.revision, goals, verified, query, host);
}

export async function createGoals(
  root: string,
  inputs: readonly GoalDefinition[],
  host: GoalHost = {},
) {
  if (!inputs.length || inputs.length > 32) throw new Error('Create one to 32 goals together.');
  const store = await open(root);
  const records = inputs.map((input) => newGoal(input, store.revision));
  for (const row of records) {
    if (store.goals.has(row.id)) throw new Error('Goal ID already in use.');
    store.goals.set(row.id, row);
  }
  graphFor([...store.goals.values()]);
  await commit(store, records, host);
  return records;
}

export async function linkGoalIssue(
  root: string,
  id: string,
  issue: GoalIssue,
  revision: string,
  host: GoalHost,
) {
  const store = await open(root);
  const goal = store.goals.get(id);
  if (
    store.revision !== revision ||
    !goal ||
    !allowedGoal(goal, store.policy) ||
    !(await permitted(store, id, host, 'read')) ||
    !(await permitted(store, id, host, 'write'))
  )
    throw new Error('Goal changed or is unavailable.');
  if (goal.issue) {
    if (goal.issue.id === issue.id && goal.issue.repository === issue.repository) return goal;
    throw new Error('Goal already linked to another issue.');
  }
  const next = parseGoal({ ...goal, issue });
  store.goals.set(id, next);
  graphFor([...store.goals.values()]);
  await commit(store, [next], host);
  return next;
}

async function blockers(store: Store, goal: ProjectGoal, host: GoalHost) {
  const reasons: GoalBlocker[] = [];
  if (goal.revision !== store.revision) reasons.push('revision');
  if (goal.failures > goal.retries) reasons.push('retries');
  for (const id of goal.dependsOn) {
    const parent = store.goals.get(id);
    if (
      !parent ||
      parent.state !== 'verified' ||
      parent.revision !== store.revision ||
      !allowedGoal(parent, store.policy) ||
      !(await permitted(store, id, host, 'read'))
    ) {
      reasons.push('dependency');
      break;
    }
  }
  if (!reasons.length)
    for (const requirement of goal.requires) {
      if (!host.ready || !(await host.ready(requirement, structuredClone(goal))))
        reasons.push(requirement);
    }
  return reasons;
}

function ensure(condition: boolean) {
  if (!condition)
    throw new Error('Invalid goal transition. Review current status and required evidence.');
}

export async function checkpointGoal(
  root: string,
  id: string,
  change: GoalChange,
  host: GoalHost = {},
) {
  const store = await open(root);
  const row = store.goals.get(id);
  if (
    !row ||
    !allowedGoal(row, store.policy) ||
    !(await permitted(store, id, host, 'read')) ||
    !(await permitted(store, id, host, 'write'))
  )
    throw new Error('Unknown or unavailable goal.');
  if (change.revision !== store.revision)
    throw new Error('Revision changed. Read goal status before confirming this checkout.');
  const next = structuredClone(row);
  const active = row.state === 'active';
  const terminal = row.state === 'cancelled' || row.state === 'verified';
  const action = change.action;
  if (action === 'revalidate') {
    ensure(row.state !== 'cancelled' && row.revision !== store.revision);
    next.revision = store.revision;
    next.state = 'queued';
    next.steps = [];
    next.evidence = [];
    next.failures = 0;
    next.blockedBy = [];
  } else if (action === 'cancel') {
    ensure(!terminal);
    next.state = 'cancelled';
    next.blockedBy = [];
  } else if (action === 'pause') {
    ensure(active);
    next.state = 'paused';
  } else if (action === 'fail') {
    ensure(active);
    next.failures++;
    if (next.failures > row.retries) {
      next.state = 'blocked';
      next.blockedBy = ['retries'];
    } else next.state = 'failed';
  } else if (action === 'block') {
    ensure(active && !!change.blocker && row.requires.includes(change.blocker));
    next.state = 'blocked';
    next.blockedBy = [change.blocker!];
  } else {
    if (action === 'start') ensure(row.state === 'queued');
    else if (action === 'resume')
      ensure(['paused', 'blocked', 'failed', 'active'].includes(row.state));
    else ensure(active && (action === 'checkpoint' || action === 'verify'));
    next.blockedBy = await blockers(store, row, host);
    next.state = next.blockedBy.length ? 'blocked' : 'active';
    if (next.state === 'active') {
      if (action === 'checkpoint') {
        ensure(!!change.step);
        if (!next.steps.includes(change.step!)) next.steps.push(change.step!);
      } else if (action === 'verify') {
        ensure(!!change.evidence && change.evidence.length === row.criteria.length);
        next.evidence = [...change.evidence!];
        next.state = 'verified';
      }
    }
  }
  if (JSON.stringify(next) !== JSON.stringify(row)) await commit(store, [next], host);
  return next;
}
