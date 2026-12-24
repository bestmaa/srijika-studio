import { randomUUID } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import type { WorkScope } from './work-permissions.js';

const dimensions = ['durationMs', 'tokens', 'costMicros'] as const;
type Unit = (typeof dimensions)[number];
type Amounts = Record<Unit, number | null>;
export type WorkLimits = Partial<Record<Unit, number>>;
export type WorkPriceSource = 'rate-card' | 'quote' | 'receipt' | 'free';
export interface WorkUsage extends Partial<Amounts> {
  priceSource?: WorkPriceSource;
}
export interface WorkBudgetOptions {
  root: string;
  revision: string;
  project?: WorkLimits;
  tasks?: Readonly<Record<string, WorkLimits>>;
  enforcement?: 'managed' | 'unsupported';
}
export interface WorkBudgetTotals {
  measured: Amounts;
  estimated: Amounts;
  reserved: Amounts;
  receipts: number;
  estimatedSources: WorkPriceSource[];
  measuredSources: WorkPriceSource[];
}
export interface WorkBudgetSnapshot extends WorkBudgetTotals {
  task: string;
  revision: string;
  project: WorkBudgetTotals;
  remaining: WorkLimits;
  unknown: Unit[];
  enforcement: 'managed' | 'unsupported';
}
export type BudgetDecision =
  | { allowed: true; id: string }
  | {
      allowed: false;
      reason: 'unsupported' | 'scope' | 'approval-required' | 'shared-limit' | 'unknown' | 'full';
      unit?: Unit;
    };

const maxEntries = 4096;
const maxUsage = Math.floor(Number.MAX_SAFE_INTEGER / maxEntries);
const empty = (): Amounts => ({ durationMs: 0, tokens: 0, costMicros: 0 });
const invalid = () => new Error('Invalid budget. Check scope, units, amounts and price source.');
const taskName = (id: string) => typeof id === 'string' && /^[a-z][a-z0-9_-]{0,63}$/u.test(id);
function checkout(root: string) {
  if (!isAbsolute(root) || dirname(root) === root || realpathSync(root) !== root) throw invalid();
  const stat = lstatSync(root, { bigint: true });
  if (!stat.isDirectory()) throw invalid();
  return [stat.dev, stat.ino, stat.birthtimeNs].join('/');
}
function amounts(row: WorkLimits | WorkUsage, usage: boolean) {
  if (
    !row ||
    typeof row !== 'object' ||
    Array.isArray(row) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(row) as object | null)
  )
    throw invalid();
  for (const [key, value] of Object.entries(row)) {
    if (usage && key === 'priceSource') continue;
    if (!dimensions.some((unit) => unit === key)) throw invalid();
    if (usage && value === null) continue;
    if (
      typeof value !== 'number' ||
      !Number.isSafeInteger(value) ||
      value < 0 ||
      value > (usage ? maxUsage : Number.MAX_SAFE_INTEGER)
    )
      throw invalid();
  }
}
function limits(row: WorkLimits) {
  amounts(row, false);
  return { ...row };
}
type Values = { amounts: Amounts; source?: WorkPriceSource };
function usage(row: WorkUsage, measured: boolean): Values {
  amounts(row, true);
  const { durationMs = null, tokens = null, costMicros = null, priceSource } = row;
  const result: Values = { amounts: { durationMs, tokens, costMicros: null } };
  if (priceSource !== undefined) {
    if (
      priceSource === 'free'
        ? costMicros !== 0
        : measured
          ? priceSource !== 'receipt'
          : priceSource !== 'rate-card' && priceSource !== 'quote'
    )
      throw invalid();
    if (costMicros !== null) {
      result.amounts.costMicros = costMicros;
      result.source = priceSource;
    }
  }
  return result;
}
interface Entry {
  task: string;
  estimate: Values;
  started: boolean;
  receipt?: Values;
}
function add(total: Amounts, next: Amounts) {
  for (const key of dimensions) {
    const a = total[key],
      b = next[key];
    total[key] = a === null || b === null ? null : a + b;
  }
}
function totals(entries: Iterable<Entry>, task?: string): WorkBudgetTotals {
  const measured = empty(),
    estimated = empty(),
    reserved = empty();
  const estimates = new Set<WorkPriceSource>(),
    receipts = new Set<WorkPriceSource>();
  let count = 0;
  for (const row of entries) {
    if (task !== undefined && task !== row.task) continue;
    if (!row.receipt) {
      add(reserved, row.estimate.amounts);
      continue;
    }
    count++;
    add(measured, row.receipt.amounts);
    add(estimated, row.estimate.amounts);
    if (row.estimate.source) estimates.add(row.estimate.source);
    if (row.receipt.source) receipts.add(row.receipt.source);
  }
  return {
    measured,
    estimated,
    reserved,
    receipts: count,
    estimatedSources: [...estimates],
    measuredSources: [...receipts],
  };
}
function remaining(row: WorkBudgetTotals, unit: Unit, cap: number) {
  const used = row.measured[unit],
    held = row.reserved[unit];
  return used === null || held === null ? null : Math.max(0, cap - used - held);
}
function approved(current: WorkLimits, update: WorkLimits) {
  const result = { ...current };
  for (const unit of dimensions) {
    const value = update[unit],
      prior = current[unit];
    if (value === undefined) continue;
    if (prior === undefined || value < prior) throw invalid();
    result[unit] = value;
  }
  return result;
}

/** One trusted host owns this synchronous ledger across all concurrent requests. */
export class WorkBudget {
  readonly #root: string;
  readonly #checkout: string;
  readonly #revision: string;
  readonly #enforcement: 'managed' | 'unsupported';
  readonly #entries = new Map<string, Entry>();
  readonly #tasks = new Map<string, WorkLimits>();
  #project: WorkLimits;
  constructor(options: WorkBudgetOptions) {
    this.#root = options.root;
    this.#checkout = checkout(options.root);
    this.#revision = options.revision;
    if (
      typeof this.#revision !== 'string' ||
      !/^[A-Za-z0-9_][A-Za-z0-9_.:@/-]{0,127}$/u.test(this.#revision)
    )
      throw invalid();
    this.#enforcement = options.enforcement ?? 'unsupported';
    if (!['managed', 'unsupported'].includes(this.#enforcement)) throw invalid();
    this.#project = options.project === undefined ? {} : limits(options.project);
    if (options.tasks !== undefined) {
      if (
        !options.tasks ||
        typeof options.tasks !== 'object' ||
        Array.isArray(options.tasks) ||
        Object.keys(options.tasks).length > 256
      )
        throw invalid();
      for (const [id, row] of Object.entries(options.tasks)) {
        if (!taskName(id)) throw invalid();
        this.#tasks.set(id, limits(row));
      }
    }
  }

  #matches(scope: WorkScope) {
    try {
      return (
        scope.root === this.#root &&
        scope.revision === this.#revision &&
        taskName(scope.task) &&
        checkout(scope.root) === this.#checkout
      );
    } catch {
      return false;
    }
  }

  snapshot(task: string): WorkBudgetSnapshot {
    if (!taskName(task)) throw invalid();
    const project = totals(this.#entries.values()),
      local = totals(this.#entries.values(), task);
    const available: WorkLimits = {},
      unknown: Unit[] = [];
    for (const unit of dimensions) {
      const caps = [remaining(local, unit, this.#tasks.get(task)?.[unit] ?? Infinity)];
      if (this.#project[unit] !== undefined)
        caps.push(remaining(project, unit, this.#project[unit]));
      const incomplete = caps.includes(null);
      if (incomplete) unknown.push(unit);
      if (this.#tasks.get(task)?.[unit] !== undefined || this.#project[unit] !== undefined)
        available[unit] = Math.min(...caps.map((cap) => cap ?? 0));
    }
    return {
      ...local,
      task,
      revision: this.#revision,
      project,
      remaining: available,
      unknown,
      enforcement: this.#enforcement,
    };
  }

  /** Set reviewed absolute ceilings. Replaying an approval cannot add another allowance. */
  approve(scope: WorkScope, ceilings: { project?: WorkLimits; task?: WorkLimits }) {
    if (!this.#matches(scope) || this.#enforcement !== 'managed') throw invalid();
    const project = approved(this.#project, limits(ceilings.project ?? {}));
    const task = approved(this.#tasks.get(scope.task) ?? {}, limits(ceilings.task ?? {}));
    this.#project = project;
    if (this.#tasks.has(scope.task)) this.#tasks.set(scope.task, task);
  }

  reserve(scope: WorkScope, estimate: WorkUsage, aliases: readonly string[] = []): BudgetDecision {
    if (this.#enforcement !== 'managed') return { allowed: false, reason: 'unsupported' };
    if (!this.#matches(scope)) return { allowed: false, reason: 'scope' };
    if (aliases.length > 63 || aliases.some((alias) => !taskName(alias) || this.#tasks.has(alias)))
      return { allowed: false, reason: 'shared-limit' };
    if (this.#entries.size >= maxEntries) return { allowed: false, reason: 'full' };
    const bound = usage(structuredClone(estimate), false),
      state = this.snapshot(scope.task);
    for (const unit of dimensions) {
      const cap = state.remaining[unit],
        request = bound.amounts[unit];
      if (cap === undefined) continue;
      if (request === null || state.unknown.includes(unit))
        return { allowed: false, reason: 'unknown', unit };
      if (request > cap) return { allowed: false, reason: 'approval-required', unit };
    }
    const id = randomUUID();
    this.#entries.set(id, { task: scope.task, estimate: bound, started: false });
    return { allowed: true, id };
  }

  /** Cancel an unused reservation or convert it into a running operation. */
  cancel(id: string) {
    const row = this.#entries.get(id);
    if (!row || row.started) throw invalid();
    this.#entries.delete(id);
  }

  start(id: string) {
    const row = this.#entries.get(id);
    if (!row || row.started || checkout(this.#root) !== this.#checkout) throw invalid();
    const state = this.snapshot(row.task);
    for (const unit of dimensions) {
      for (const [cap, scope] of [
        [this.#project[unit], state.project],
        [this.#tasks.get(row.task)?.[unit], state],
      ] as const) {
        if (cap === undefined) continue;
        const used = scope.measured[unit],
          held = scope.reserved[unit];
        if (used === null || held === null || used + held > cap) throw invalid();
      }
    }
    row.started = true;
  }

  settle(id: string, receipt: WorkUsage) {
    const row = this.#entries.get(id);
    if (!row?.started || row.receipt) throw invalid();
    row.receipt = usage(receipt, true);
  }

  /** Fill missing receipt counters without overwriting previously observed values. */
  reconcile(id: string, receipt: WorkUsage) {
    const prior = this.#entries.get(id)?.receipt;
    if (!prior) throw invalid();
    const next = usage(receipt, true);
    for (const unit of dimensions) {
      const actual = next.amounts[unit];
      if (actual !== null && prior.amounts[unit] !== null && actual !== prior.amounts[unit])
        throw invalid();
    }
    if (next.source && prior.source && next.source !== prior.source) throw invalid();
    for (const unit of dimensions) prior.amounts[unit] ??= next.amounts[unit];
    if (next.source) prior.source = next.source;
  }
}
