import { Type, type Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import { digest } from '../backend/impact.js';
import { WorkBudget, type WorkUsage } from '../work-budget.js';
import {
  workPolicy,
  type WorkPolicyLimits,
  type WorkPolicyOptions,
  type WorkPolicySnapshot,
} from './types.js';

const strict = { additionalProperties: false };
const count = Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER });
const amount = Type.Optional(Type.Union([count, Type.Null()]));
const usage = Type.Object(
  {
    durationMs: amount,
    tokens: amount,
    costMicros: amount,
    priceSource: Type.Optional(
      Type.Union(['free', 'receipt', 'quote', 'rate-card'].map((value) => Type.Literal(value))),
    ),
  },
  strict,
);
const limits = Type.Object(
  {
    durationMs: Type.Optional(count),
    tokens: Type.Optional(count),
    costMicros: Type.Optional(count),
    contextTokens: Type.Optional(count),
  },
  strict,
);
const id = Type.String({ pattern: '^[a-f0-9-]{36}$' });
const task = Type.String({ pattern: '^t[a-f0-9]{63}$' });
const caps = Type.Object(
  {
    kind: Type.Literal('limits'),
    project: Type.Optional(limits),
    tasks: Type.Record(task, limits, { ...strict, maxProperties: 256 }),
  },
  strict,
);
const hold = Type.Object(
  {
    kind: Type.Literal('reserve'),
    id,
    task,
    revision: Type.String({ pattern: '^[a-f0-9]{64}$' }),
    operation: Type.Union([
      Type.Literal('inspect'),
      Type.Literal('verify'),
      Type.Literal('create'),
      Type.Literal('repair'),
    ]),
    mode: Type.Union([Type.Literal('economy'), Type.Literal('balanced'), Type.Literal('deep')]),
    contextTokens: count,
    estimate: usage,
  },
  strict,
);
const schema = Type.Union([
  caps,
  hold,
  Type.Object({ kind: Type.Literal('start'), id }, strict),
  Type.Object({ kind: Type.Literal('cancel'), id }, strict),
  Type.Object(
    {
      kind: Type.Literal('finish'),
      id,
      measured: usage,
      receipt: Type.Optional(Type.String({ pattern: '^[a-f0-9]{64}$' })),
    },
    strict,
  ),
  Type.Object({ kind: Type.Literal('reconcile'), id, measured: usage }, strict),
]);

export type Event = Static<typeof schema>;
type Caps = Static<typeof caps>;
type Reservation = Static<typeof hold> & { localId: string; started: boolean; settled: boolean };

export function taskKey(name: string) {
  if (typeof name !== 'string' || !/^[a-z][a-z0-9_-]{0,63}$/.test(name))
    throw new Error('Invalid work task.');
  return 't' + digest(name).slice(0, 63);
}

function merge(current: WorkPolicyLimits, next: WorkPolicyLimits) {
  for (const key of ['tokens', 'durationMs', 'costMicros', 'contextTokens'] as const) {
    if (next[key] !== undefined && current[key] !== undefined && current[key] !== next[key])
      throw new Error('Project or task limits changed. Reopen with the existing ceilings.');
  }
  return { ...current, ...next };
}
function budgetLimits(limits: WorkPolicyLimits) {
  const result = { ...limits };
  delete result.contextTokens;
  return result;
}

export function history(options: WorkPolicyOptions, changes: unknown[]) {
  const { root, revision } = options;
  const events = changes.map((value) => {
    if (!Value.Check(schema, value)) throw new Error('Invalid work policy checkpoint.');
    return value;
  });
  let project: WorkPolicyLimits = {};
  const tasks: Record<string, WorkPolicyLimits> = {};
  for (const event of events) {
    if (event.kind !== 'limits') continue;
    project = merge(project, event.project ?? {});
    for (const [name, value] of Object.entries(event.tasks))
      tasks[name] = merge(tasks[name] ?? {}, value);
  }
  const pending: Caps = { kind: 'limits', tasks: {} };
  function configure(name: string | undefined, value: WorkPolicyLimits) {
    if (!Value.Check(limits, value)) throw new Error('Invalid work policy limit.');
    const prior = name ? (tasks[name] ?? {}) : project;
    const result = merge(prior, value);
    if (Object.keys(prior).length === Object.keys(result).length) return;
    if (name) pending.tasks[name] = tasks[name] = result;
    else pending.project = project = result;
  }
  if (options.project !== undefined) configure(undefined, options.project);
  for (const [name, value] of Object.entries(options.tasks ?? {})) configure(taskKey(name), value);
  const budget = new WorkBudget({
    root,
    revision,
    enforcement: 'managed',
    project: budgetLimits(project),
    tasks: Object.fromEntries(
      Object.entries(tasks).map(([key, value]) => [key, budgetLimits(value)]),
    ),
  });
  const entries = new Map<string, Reservation>();
  const receipts = new Set<string>();
  function lookup(id: string) {
    const entry = entries.get(id);
    if (!entry) throw new Error('Unknown work reservation.');
    return entry;
  }
  for (const event of events) {
    if (event.kind === 'limits') continue;
    if (event.kind === 'reserve') {
      const policy = workPolicy(event.mode);
      const result = budget.reserve(
        { root, revision, task: event.task },
        event.estimate as WorkUsage,
      );
      if (
        !result.allowed ||
        entries.has(event.id) ||
        !policy.operations.includes(event.operation) ||
        event.contextTokens > policy.contextTokens
      )
        throw new Error('Cannot replay work history within these limits.');
      entries.set(event.id, { ...event, localId: result.id, started: false, settled: false });
      continue;
    }
    const row = lookup(event.id);
    switch (event.kind) {
      case 'start':
        budget.start(row.localId);
        row.started = true;
        break;
      case 'cancel':
        budget.cancel(row.localId);
        entries.delete(event.id);
        break;
      case 'finish':
        budget.settle(row.localId, event.measured as WorkUsage);
        row.settled = true;
        if (event.receipt) receipts.add(event.receipt);
        break;
      case 'reconcile':
        budget.reconcile(row.localId, event.measured as WorkUsage);
        break;
    }
  }
  function snapshot(name: string): WorkPolicySnapshot {
    const task = taskKey(name);
    const report = budget.snapshot(task);
    const context = {
      estimated: 0,
      reserved: 0,
      remaining: null as number | null,
      project: { estimated: 0, reserved: 0 },
    };
    const outstanding: WorkPolicySnapshot['outstanding'] = [];
    for (const row of entries.values()) {
      const key = row.settled ? 'estimated' : 'reserved';
      context.project[key] += row.contextTokens;
      if (task !== row.task) continue;
      context[key] += row.contextTokens;
      if (!row.settled)
        outstanding.push({ id: row.id, operation: row.operation, started: row.started });
    }
    const left = Math.min(
      (project.contextTokens ?? Infinity) - context.project.estimated - context.project.reserved,
      (tasks[task]?.contextTokens ?? Infinity) - context.estimated - context.reserved,
    );
    if (Number.isFinite(left)) context.remaining = Math.max(0, left);
    return {
      ...report,
      task: name,
      context,
      outstanding,
      enforcement: options.enforcement ?? 'unsupported',
    };
  }
  const updates: Event[] = pending.project || Object.keys(pending.tasks).length ? [pending] : [];
  return { budget, entries, lookup, receipts, snapshot, updates };
}
