import type { WorkPermissions } from './work-permissions.js';
import type { DisclosurePolicy } from './disclosure.js';

const statuses = [
  'queued',
  'active',
  'paused',
  'blocked',
  'failed',
  'cancelled',
  'verified',
] as const;
const resources = ['credential', 'device', 'approval'] as const;
type State = (typeof statuses)[number];
export type GoalRequirement = (typeof resources)[number];
export type GoalBlocker = GoalRequirement | 'dependency' | 'revision' | 'retries' | 'permission';
const blockers = ['dependency', 'revision', 'retries', 'permission', ...resources];
export interface GoalIssue {
  repository: string;
  id: number;
}

export interface GoalDefinition {
  id: string;
  title: string;
  criteria: readonly string[];
  dependsOn?: readonly string[];
  requires?: readonly GoalRequirement[];
  retries?: number;
  issue?: GoalIssue;
}
export interface ProjectGoal {
  id: string;
  title: string;
  criteria: string[];
  dependsOn: string[];
  requires: GoalRequirement[];
  retries: number;
  failures: number;
  state: State;
  revision: string;
  steps: string[];
  evidence: string[];
  blockedBy: GoalBlocker[];
  issue?: GoalIssue;
}
export type GoalAction =
  | 'start'
  | 'checkpoint'
  | 'pause'
  | 'resume'
  | 'block'
  | 'fail'
  | 'cancel'
  | 'verify'
  | 'revalidate';
export interface GoalChange {
  action: GoalAction;
  revision: string;
  step?: string;
  evidence?: readonly string[];
  blocker?: GoalRequirement;
}
export interface GoalHost {
  boundary?: WorkPermissions;
  ready?: (requirement: GoalRequirement, goal: Readonly<ProjectGoal>) => Promise<boolean>;
  permitted?: (
    scope: { root: string; task: string; revision: string },
    mode: 'read' | 'write',
  ) => Promise<boolean>;
}

const idPattern = /^[a-z][a-z0-9_-]{0,63}$/u;
const text = (value: unknown): value is string =>
  typeof value === 'string' && !!value.trim() && value.length <= 256;
function list(value: unknown, limit: number, valid: (item: string) => boolean) {
  return (
    Array.isArray(value) &&
    value.length <= limit &&
    new Set(value).size === value.length &&
    value.every((item) => text(item) && valid(item))
  );
}
const integer = (v: number, max: number) => Number.isSafeInteger(v) && v >= 0 && v <= max;

export function validGoalIssue(value: unknown): value is GoalIssue {
  const issue = value as GoalIssue;
  return (
    !!issue &&
    typeof issue === 'object' &&
    Object.keys(issue).length === 2 &&
    typeof issue.repository === 'string' &&
    /^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}$/u.test(issue.repository) &&
    !/\/(?:\.|\.\.)$/u.test(issue.repository) &&
    Number.isSafeInteger(issue.id) &&
    issue.id > 0
  );
}

export function parseGoal(value: unknown) {
  const v = value as ProjectGoal;
  if (
    !v ||
    typeof v !== 'object' ||
    !text(v.id) ||
    !idPattern.test(v.id) ||
    !text(v.title) ||
    !text(v.revision) ||
    !/^[a-f0-9]{64}$/u.test(v.revision) ||
    !statuses.includes(v.state) ||
    !integer(v.retries, 10) ||
    !integer(v.failures, v.retries + 1) ||
    (v.issue !== undefined && !validGoalIssue(v.issue)) ||
    !list(v.criteria, 16, () => true) ||
    !v.criteria.length ||
    !list(v.dependsOn, 32, (id) => idPattern.test(id)) ||
    !list(v.requires, 3, (item) => resources.some((r) => r === item)) ||
    !list(v.blockedBy, 7, (b) => blockers.includes(b)) ||
    !list(v.steps, 64, () => true) ||
    !list(v.evidence, 16, () => true) ||
    (v.state === 'verified' ? v.criteria.length !== v.evidence.length : v.evidence.length !== 0) ||
    (v.state === 'blocked') !== !!v.blockedBy.length ||
    Object.keys(v).some(
      (key) =>
        ![
          'id',
          'title',
          'criteria',
          'dependsOn',
          'requires',
          'retries',
          'failures',
          'state',
          'revision',
          'steps',
          'evidence',
          'blockedBy',
          'issue',
        ].includes(key),
    )
  )
    throw new Error('Invalid local goal. Check IDs, unique criteria, dependencies and evidence.');
  return structuredClone(v);
}
export function allowedGoal(g: ProjectGoal, policy: DisclosurePolicy) {
  return [
    g.id,
    g.title,
    ...(g.issue ? [g.issue.repository] : []),
    ...g.criteria,
    ...g.dependsOn,
    ...g.steps,
    ...g.evidence,
  ].every(policy.allowsText);
}

export function graphFor(values: unknown[]) {
  const goals = new Map<string, ProjectGoal>();
  for (const value of values) {
    const goal = parseGoal(value);
    goals.set(goal.id, goal);
  }
  if (goals.size > 256) throw new Error('At most 256 goals per checkout.');
  const links = new Set<string>();
  for (const { issue } of goals.values()) {
    if (!issue) continue;
    const key = issue.repository + ':' + issue.id;
    if (links.has(key)) throw new Error('GitHub issue already linked to a goal.');
    links.add(key);
  }
  const visited = new Set<string>(),
    visiting = new Set<string>();
  function walk(id: string) {
    if (visited.has(id)) return;
    if (visiting.has(id)) throw new Error('Cyclic goal dependency.');
    const goal = goals.get(id);
    if (!goal) throw new Error('Unknown goal dependency.');
    visiting.add(id);
    goal.dependsOn.forEach(walk);
    visiting.delete(id);
    visited.add(id);
  }
  for (const id of goals.keys()) walk(id);
  return goals;
}

export function newGoal(input: GoalDefinition, revision: string): ProjectGoal {
  return parseGoal({
    id: input.id,
    title: input.title,
    criteria: input.criteria,
    dependsOn: input.dependsOn ?? [],
    requires: input.requires ?? [],
    retries: input.retries ?? 2,
    failures: 0,
    revision,
    ...(input.issue && { issue: input.issue }),
    state: 'queued',
    blockedBy: [],
    steps: [],
    evidence: [],
  });
}
