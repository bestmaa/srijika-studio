import type {
  BudgetDecision,
  WorkBudgetOptions,
  WorkBudgetSnapshot,
  WorkLimits,
  WorkUsage,
} from '../work-budget.js';
import type { TaskRequirements, TaskRoutingHost } from '../task-routing.js';
import type { RecordingResult, UsageAdapter, UsageTask } from '../usage.js';

export type WorkPolicyMode = 'economy' | 'balanced' | 'deep';
export type PolicyOperation = 'inspect' | 'create' | 'verify' | 'repair' | 'manual';
export interface WorkPolicy {
  mode: WorkPolicyMode;
  depth: 1 | 2 | 3;
  contextTokens: number;
  operations: readonly PolicyOperation[];
}

export function workPolicy(mode: WorkPolicyMode): WorkPolicy {
  const operations: PolicyOperation[] = ['inspect', 'verify', 'create'];
  switch (mode) {
    case 'economy':
      return { mode, depth: 1, contextTokens: 2048, operations };
    case 'balanced':
      return { mode, depth: 2, contextTokens: 8192, operations: [...operations, 'repair'] };
    case 'deep':
      return { mode, depth: 3, contextTokens: 32768, operations: [...operations, 'repair'] };
    default:
      throw new Error('Choose economy, balanced or deep.');
  }
}

export type WorkPolicyLimits = WorkLimits & { contextTokens?: number };
export interface WorkPolicyOptions extends Omit<WorkBudgetOptions, 'project' | 'tasks'> {
  mode: WorkPolicyMode;
  project?: WorkPolicyLimits;
  tasks?: Readonly<Record<string, WorkPolicyLimits>>;
}
export interface PolicyRequest {
  task: string;
  operation: PolicyOperation;
  approved?: boolean;
  contextTokens?: number;
  estimate: WorkUsage;
  routing?: {
    requirements: TaskRequirements;
    host: Omit<TaskRoutingHost, 'scope' | 'budget'>;
  };
}
export interface PolicyProvider {
  provider: string;
  task: UsageTask;
  model?: string;
  response: unknown;
  adapter?: UsageAdapter<unknown>;
}
export type PolicyDecision =
  | (BudgetDecision & { route?: string })
  | { allowed: false; reason: 'operation' | 'context' | 'routing' };
export interface WorkPolicySnapshot extends WorkBudgetSnapshot {
  context: {
    estimated: number;
    reserved: number;
    remaining: number | null;
    project: { estimated: number; reserved: number };
  };
  outstanding: { id: string; operation: PolicyOperation; started: boolean }[];
}
export interface WorkPolicyStore {
  reserve(request: PolicyRequest): Promise<PolicyDecision>;
  start(id: string): Promise<void>;
  finish(
    id: string,
    measured: WorkUsage,
    provider?: PolicyProvider,
  ): Promise<{ usage: RecordingResult | 'none' }>;
  cancel(id: string, measured?: WorkUsage): Promise<void>;
  reconcile(id: string, measured: WorkUsage): Promise<void>;
  snapshot(task: string): Promise<WorkPolicySnapshot>;
}
