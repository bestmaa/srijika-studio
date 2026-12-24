import type { DisclosurePolicy } from './disclosure.js';
import { allowedGoal, parseGoal, type GoalHost, type ProjectGoal } from './goal-model.js';
import type { ProjectTask, TaskResources } from './schedule-plan.js';

export type TaskBlocker =
  'claim' | 'permission' | 'worktree' | 'budget' | 'revision' | 'preflight' | 'admission';
export interface TaskRequest {
  root: string;
  task: ProjectTask;
  goals: readonly ProjectGoal[];
  attempt: number;
  timeoutMs: number;
  reserved: TaskResources;
  signal: AbortSignal;
}
export interface TaskProof {
  evidence: readonly string[];
  outputs: readonly string[];
}
export type TaskOutcome =
  | { state: 'verified'; proof: TaskProof }
  | { state: 'failed'; reason: 'worker' | 'verification' | 'timeout' | 'lost'; retryable: boolean }
  | { state: 'cancelled' };
export interface TaskLease<T> {
  run(signal: AbortSignal): Promise<{ ok: true; value: T } | { ok: false; retryable?: boolean }>;
  verify(value: T, signal: AbortSignal): Promise<TaskProof | null>;
  /** Resolve true only when every process in this attempt has stopped. */
  stop(): Promise<boolean>;
  /** Record the result and relinquish claims and reservations. */
  release(outcome: TaskOutcome): Promise<void>;
}
export interface TaskProgress {
  goal: string;
  state: 'running' | 'retrying' | 'blocked' | 'failed' | 'cancelled' | 'verified' | 'lost';
  attempt: number;
  reason?: string;
  blockedOn?: string;
}
export interface ScheduleHost<T> extends GoalHost {
  signal?: AbortSignal;
  progress?: (event: TaskProgress) => void;
  acquire(request: TaskRequest): Promise<TaskLease<T> | { blocked: TaskBlocker }>;
}

const failure = (
  reason: 'worker' | 'verification' | 'lost' | 'timeout',
  retryable = false,
): TaskOutcome => ({ state: 'failed', reason, retryable });

function valid(
  proof: TaskProof | null,
  goal: ProjectGoal,
  outputs: readonly string[],
  policy: DisclosurePolicy,
) {
  if (
    !proof ||
    !Array.isArray(proof.outputs) ||
    proof.outputs.length !== outputs.length ||
    new Set(proof.outputs).size !== outputs.length ||
    !outputs.every((id) => proof.outputs.includes(id))
  )
    return false;
  return allowedGoal(
    parseGoal({ ...goal, state: 'verified', blockedBy: [], evidence: proof.evidence }),
    policy,
  );
}

export async function executeAttempt<T>(
  lease: TaskLease<T>,
  request: TaskRequest,
  policy: DisclosurePolicy,
) {
  const controller = new AbortController();
  const { signal, timeoutMs } = request;
  const cancel = () => controller.abort();
  signal.addEventListener('abort', cancel, { once: true });
  let interrupt!: () => void;
  const interrupted = new Promise<null>((resolve) => {
    interrupt = () => resolve(null);
  });
  controller.signal.addEventListener('abort', interrupt, { once: true });
  const timer = setTimeout(cancel, timeoutMs);
  async function work(): Promise<TaskOutcome> {
    const result = await lease.run(controller.signal);
    if (controller.signal.aborted) return { state: 'cancelled' };
    if (!result.ok) return failure('worker', result.retryable === true);
    try {
      const proof = await lease.verify(result.value, controller.signal);
      if (!proof || !valid(proof, request.goals[0]!, request.task.outputs ?? [], policy))
        return failure('verification');
      return {
        state: 'verified',
        proof: { outputs: [...proof.outputs], evidence: [...proof.evidence] },
      };
    } catch {
      return failure('verification');
    }
  }
  let outcome: TaskOutcome | null;
  try {
    if (signal.aborted) return { state: 'cancelled' } as const;
    outcome = await Promise.race([work(), interrupted]);
  } catch {
    outcome = failure('lost', true);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
  }
  if (outcome === null || (outcome.state === 'failed' && outcome.reason === 'lost')) {
    cancel();
    let deadline: ReturnType<typeof setTimeout> | undefined;
    try {
      const timedOut = new Promise<false>((resolve) => {
        deadline = setTimeout(() => resolve(false), timeoutMs);
      });
      if ((await Promise.race([lease.stop(), timedOut])) !== true) return null;
    } catch {
      return null;
    } finally {
      clearTimeout(deadline);
    }
    if (signal.aborted) return { state: 'cancelled' } as const;
    return outcome ?? failure('timeout', true);
  }
  return outcome;
}
