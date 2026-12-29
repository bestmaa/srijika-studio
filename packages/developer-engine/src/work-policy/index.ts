import { randomUUID } from 'node:crypto';
import { projectIdentity } from '../artifact-store.js';
import { digest } from '../backend/impact.js';
import { checkedJson } from '../extension-validation.js';
import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { recommendTaskRoute, taskRequirements } from '../task-routing.js';
import type { WorkUsage } from '../work-budget.js';
import { readJournal, recordCheckpoint } from '../work-journal.js';
import { history, taskKey, type Event } from './history.js';
import { accounting } from './provider.js';
import {
  workPolicy,
  type PolicyDecision,
  type WorkPolicyOptions,
  type WorkPolicyStore,
} from './types.js';

export * from './types.js';

type Ledger = ReturnType<typeof history>;
const usage = (value: WorkUsage) => checkedJson(value, 1024) as WorkUsage;
const changed = (error: unknown) =>
  error instanceof Error &&
  error.cause instanceof Error &&
  'code' in error.cause &&
  error.cause.code === 'EEXIST';

export async function openWorkPolicy(input: WorkPolicyOptions): Promise<WorkPolicyStore> {
  const options = checkedJson(input, 65536) as WorkPolicyOptions;
  const { root, revision, mode, enforcement = 'unsupported' } = options;
  const policy = workPolicy(mode);
  if (
    !['unsupported', 'managed'].includes(enforcement) ||
    (options.tasks !== undefined &&
      (!options.tasks ||
        typeof options.tasks !== 'object' ||
        Array.isArray(options.tasks) ||
        Object.keys(options.tasks).length > 256))
  )
    throw new Error('Invalid work policy options.');
  const fs = await SrijikaProjectFileSystem.open(root);
  const checkout = await projectIdentity(fs);
  const storage = process.env['XDG_STATE_HOME'];
  async function matches() {
    if (storage !== process.env['XDG_STATE_HOME'] || (await projectIdentity(fs)) !== checkout)
      throw new Error('Work policy storage or checkout changed.');
  }
  async function read() {
    await matches();
    const base = await readJournal(fs, 'policy');
    return { base, state: history(options, base.changes) };
  }
  await read();

  async function change<T>(
    apply: (state: Ledger, events: Event[], sequence: number) => T | Promise<T>,
  ): Promise<T> {
    if (enforcement !== 'managed') throw new Error('Managed accounting is unavailable.');
    for (let attempt = 0; attempt < 32; attempt++) {
      const { base, state } = await read();
      const events: Event[] = [];
      const result = await apply(state, events, base.sequence);
      if (!events.length) return result;
      await matches();
      try {
        await recordCheckpoint(fs, base, events, 'policy');
        return result;
      } catch (error) {
        if (!changed(error)) throw error;
      }
    }
    throw new Error('Work accounting is busy. Retry after reading the current snapshot.');
  }

  return {
    async reserve(request) {
      if (enforcement !== 'managed') return { allowed: false, reason: 'unsupported' };
      const { task, operation, routing, approved } = request;
      if (operation === 'manual' || !policy.operations.includes(operation))
        return { allowed: false, reason: 'operation' };
      if ((operation === 'create' || operation === 'repair') && approved !== true)
        return { allowed: false, reason: 'approval-required' };
      const required = routing && taskRequirements(routing.requirements);
      const count = request.contextTokens ?? 0;
      const contextTokens = Math.max(count, required?.contextTokens ?? 0);
      if (!Number.isSafeInteger(count) || count < 0 || contextTokens > policy.contextTokens)
        return { allowed: false, reason: 'context' };
      const bound = usage(request.estimate);
      const key = taskKey(task);
      return change<PolicyDecision>(async (state, events, sequence) => {
        const snapshot = state.snapshot(task);
        const pending = [...state.entries.values()].reduce(
          (n, entry) => n + (entry.settled ? 0 : entry.started ? 1 : 2),
          0,
        );
        if (sequence + pending + 3 > 4000) return { allowed: false, reason: 'full' };
        if (contextTokens > (snapshot.context.remaining ?? Infinity))
          return { allowed: false, reason: 'context' };
        let estimate = bound;
        let route: string | undefined;
        if (routing && required) {
          const host = { ...routing.host, routes: structuredClone(routing.host.routes) };
          const advice = await recommendTaskRoute(required, {
            ...host,
            scope: { root, revision, task },
            budget: snapshot,
          });
          if (!advice.suggested) return { allowed: false, reason: 'routing' };
          route = advice.suggested;
          const selected = host.routes.find((candidate) => candidate.id === route)!;
          estimate = usage(selected.estimate ?? bound);
          if (estimate.tokens != null && estimate.tokens < contextTokens)
            return { allowed: false, reason: 'context' };
        }
        const decision = state.budget.reserve({ root, revision, task: key }, estimate);
        if (!decision.allowed) return decision;
        const id = randomUUID();
        events.push(...state.updates, {
          kind: 'reserve',
          id,
          task: key,
          mode,
          operation,
          revision: digest(revision),
          contextTokens,
          estimate,
        });
        return { allowed: true, id, ...(route ? { route } : {}) };
      });
    },
    async start(id) {
      await change((state, events) => {
        const item = state.lookup(id);
        if (item.revision !== digest(revision) || item.mode !== mode)
          throw new Error('Reservation scope changed.');
        state.budget.start(item.localId);
        events.push({ kind: 'start', id });
      });
    },
    async finish(id, measured, provider) {
      const result = accounting(root, usage(measured), provider);
      const receipt =
        'receipt' in result && typeof result.receipt === 'string' ? result.receipt : undefined;
      await change((state, events) => {
        if (receipt && state.receipts.has(receipt))
          throw new Error('Provider receipt already accounted for.');
        state.budget.settle(state.lookup(id).localId, result.measured);
        events.push({
          kind: 'finish',
          id,
          measured: result.measured,
          ...(receipt ? { receipt } : {}),
        });
      });
      return { usage: await result.save() };
    },
    async cancel(id, measured = {}) {
      const value = usage(measured);
      await change((state, events) => {
        const item = state.lookup(id);
        if (item.started) {
          state.budget.settle(item.localId, value);
          events.push({ kind: 'finish', id, measured: value });
        } else {
          state.budget.cancel(item.localId);
          events.push({ kind: 'cancel', id });
        }
      });
    },
    async reconcile(id, measured) {
      const value = usage(measured);
      await change((state, events) => {
        state.budget.reconcile(state.lookup(id).localId, value);
        events.push({ kind: 'reconcile', id, measured: value });
      });
    },
    async snapshot(task) {
      return (await read()).state.snapshot(task);
    },
  };
}
