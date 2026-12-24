import type { ScheduleHost, TaskOutcome, TaskRequest } from './task-scheduler.js';
import type { BudgetDecision, WorkBudget, WorkUsage } from './work-budget.js';

export interface TaskMeter {
  estimate(request: TaskRequest): WorkUsage | Promise<WorkUsage>;
  receipt(request: TaskRequest, outcome: TaskOutcome, id: string): WorkUsage | Promise<WorkUsage>;
  denied?(request: TaskRequest, decision: Extract<BudgetDecision, { allowed: false }>): void;
  reserved?(request: TaskRequest, id: string): void;
}

/** Reserve once per admitted attempt, including retries. Receipts also cover failed or cancelled work. */
export function budgetedScheduleHost<T>(
  host: ScheduleHost<T>,
  budget: WorkBudget,
  meter: TaskMeter,
): ScheduleHost<T> {
  return {
    ...(host.signal && { signal: host.signal }),
    ...(host.permitted && { permitted: host.permitted.bind(host) }),
    ...(host.ready && { ready: host.ready.bind(host) }),
    ...(host.boundary && { boundary: host.boundary }),
    ...(host.progress && { progress: host.progress.bind(host) }),
    async acquire(request) {
      const first = request.goals[0];
      if (!first || first.id !== request.task.goal) return { blocked: 'budget' };
      const scope = { root: request.root, task: first.id, revision: first.revision };
      const aliases = request.goals.slice(1).map((row) => row.id);
      const decision = budget.reserve(scope, await meter.estimate(request), aliases);
      if (!decision.allowed) {
        meter.denied?.(request, decision);
        return { blocked: 'budget' };
      }
      const { id } = decision;
      let lease;
      try {
        meter.reserved?.(request, id);
        lease = await host.acquire(request);
      } catch (error) {
        budget.cancel(id);
        throw error;
      }
      if ('blocked' in lease) {
        budget.cancel(id);
        return lease;
      }
      let started = false;
      return {
        run(signal) {
          try {
            budget.start(id);
          } catch {
            return Promise.resolve({ ok: false as const });
          }
          started = true;
          return lease.run(signal);
        },
        verify: (value, signal) => lease.verify(value, signal),
        stop: () => lease.stop(),
        async release(outcome) {
          if (!started) budget.cancel(id);
          else {
            try {
              budget.settle(id, await meter.receipt(request, outcome, id));
            } catch {
              budget.settle(id, {});
            }
          }
          await lease.release(outcome);
        },
      };
    },
  };
}
