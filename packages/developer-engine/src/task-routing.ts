import { createHash } from 'node:crypto';
import type { WorkBudgetSnapshot, WorkUsage } from './work-budget.js';
import type { WorkOperation, WorkPermissions, WorkScope } from './work-permissions.js';

const tasks = ['inspect', 'plan', 'edit', 'review', 'test', 'build'] as const;
const scopes = ['symbol', 'file', 'project', 'workspace'] as const;
const capabilities = ['text', 'structured-output', 'image-input', 'functions'] as const;
const reasoning = ['low', 'medium', 'high'] as const;
const limits = ['durationMs', 'tokens', 'costMicros'] as const;

export interface TaskRequirements {
  version: 1;
  type: (typeof tasks)[number];
  scope: (typeof scopes)[number];
  contextTokens: number;
  maxLatencyMs?: number;
  required: readonly (typeof capabilities)[number][];
  reasoning?: (typeof reasoning)[number];
}

function isList(value: unknown): boolean {
  return Array.isArray(value);
}

function count(n: number | null | undefined, min = 1): n is number {
  return n != null && Number.isSafeInteger(n) && n >= min;
}

/** Copy only coarse requirements. Project identifiers and content stay with the host. */
export function taskRequirements(input: Omit<TaskRequirements, 'version'>): TaskRequirements {
  const { type, scope, contextTokens, maxLatencyMs, required, reasoning: level } = input;
  if (
    !tasks.includes(type) ||
    !scopes.includes(scope) ||
    !count(contextTokens) ||
    (maxLatencyMs !== undefined && !count(maxLatencyMs)) ||
    (level !== undefined && !reasoning.includes(level)) ||
    !isList(required) ||
    required.length > capabilities.length ||
    ![...required].every((name) => capabilities.includes(name))
  )
    throw new Error('Invalid task requirements.');
  return Object.freeze({
    version: 1,
    type,
    scope,
    contextTokens,
    ...(maxLatencyMs !== undefined && { maxLatencyMs }),
    required: Object.freeze([...new Set(required)].sort()),
    ...(level !== undefined && { reasoning: level }),
  });
}

export interface TaskRoute {
  id: string;
  runtime: 'local' | 'remote';
  available: boolean;
  contextTokens: number;
  capabilities: TaskRequirements['required'];
  reasoning?: readonly NonNullable<TaskRequirements['reasoning']>[];
  estimate?: WorkUsage;
}

export interface TaskRoutingHost {
  version: 1;
  current: string;
  manual?: boolean;
  localOnly?: boolean;
  approvedAlternatives?: readonly string[];
  routes: readonly TaskRoute[];
  scope?: WorkScope;
  budget?: Pick<WorkBudgetSnapshot, 'task' | 'revision' | 'remaining' | 'unknown' | 'enforcement'>;
  remote?: { boundary: WorkPermissions; paths: readonly string[]; approval: string };
}

type RouteIssue =
  | 'unavailable'
  | 'local-only'
  | 'consent'
  | 'context'
  | 'capability'
  | 'latency'
  | 'reasoning'
  | 'budget'
  | 'stale-budget'
  | 'unknown-budget'
  | 'unsupported-budget';

export interface TaskRecommendation {
  status: 'unsupported' | 'blocked' | 'recommended';
  suggested: string | null;
  rejected: { id: string; reason: RouteIssue }[];
}

function alias(id: string) {
  return typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(id);
}

/** Prepare the exact network operation for separate host review and one-use approval. */
export function taskRouteOperation(
  request: TaskRequirements,
  destination: string,
  scope: WorkScope,
  paths: readonly string[],
): WorkOperation {
  if (request.version !== 1 || !alias(destination) || !isList(paths))
    throw new Error('Invalid route operation.');
  const digest = createHash('sha256')
    .update(JSON.stringify(taskRequirements(request)))
    .digest('hex');
  return {
    scope,
    capability: 'network',
    action: 'route.' + digest,
    destination,
    paths: [...paths],
  };
}

function checkBudget(
  request: TaskRequirements,
  route: TaskRoute,
  { budget, scope }: TaskRoutingHost,
): RouteIssue | undefined {
  if (!budget) return;
  if (!scope || scope.task !== budget.task || scope.revision !== budget.revision)
    return 'stale-budget';
  for (const field of limits) {
    const left = budget.remaining[field];
    if (left === undefined) continue;
    if (budget.enforcement !== 'managed') return 'unsupported-budget';
    const estimate = route.estimate?.[field];
    if (
      budget.unknown.includes(field) ||
      !count(left, 0) ||
      !count(estimate, field === 'costMicros' ? 0 : 1)
    )
      return 'unknown-budget';
    if (field === 'costMicros') {
      const source = route.estimate?.priceSource;
      if (source === 'free' ? estimate !== 0 : source !== 'quote' && source !== 'rate-card')
        return 'unknown-budget';
    }
    if (estimate > left || (field === 'tokens' && request.contextTokens > left)) return 'budget';
  }
}

async function rejection(
  request: TaskRequirements,
  route: TaskRoute | undefined,
  host: TaskRoutingHost,
): Promise<RouteIssue | undefined> {
  if (route?.available !== true || !['local', 'remote'].includes(route.runtime))
    return 'unavailable';
  if (route.runtime === 'remote' && host.localOnly !== false) return 'local-only';
  if (!count(route.contextTokens) || route.contextTokens < request.contextTokens) return 'context';
  if (
    !isList(route.capabilities) ||
    !request.required.every((name) => route.capabilities.includes(name))
  )
    return 'capability';
  if (
    request.reasoning &&
    (!isList(route.reasoning) || !route.reasoning?.includes(request.reasoning))
  )
    return 'reasoning';
  if (
    request.maxLatencyMs !== undefined &&
    (!count(route.estimate?.durationMs) || route.estimate.durationMs > request.maxLatencyMs)
  )
    return 'latency';
  const problem = checkBudget(request, route, host);
  if (problem) return problem;
  if (route.runtime === 'remote') {
    const { scope, remote } = host;
    if (!scope || !remote?.approval) return 'consent';
    const operation = taskRouteOperation(request, route.id, scope, remote.paths);
    const decision = await remote.boundary.check({ ...operation, approval: remote.approval });
    if (!decision.allowed) return 'consent';
  }
}

/** Ordered first fit. No execution, approval consumption, limit changes or provider discovery. */
export async function recommendTaskRoute(
  input: TaskRequirements,
  host?: TaskRoutingHost,
): Promise<TaskRecommendation> {
  if (host?.version !== 1 || input.version !== 1)
    return { status: 'unsupported', suggested: null, rejected: [] };
  const request = taskRequirements(input);
  const { routes, current, approvedAlternatives = [] } = host;
  if (
    !alias(current) ||
    !isList(routes) ||
    routes.length > 64 ||
    !isList(approvedAlternatives) ||
    approvedAlternatives.length > 64 ||
    ![...approvedAlternatives].every(alias) ||
    routes.some((route) => !alias(route.id)) ||
    new Set(routes.map((route) => route.id)).size !== routes.length
  )
    throw new Error('Invalid task routes.');
  const rejected: TaskRecommendation['rejected'] = [];
  for (const id of new Set([current, ...(host.manual ? [] : approvedAlternatives)])) {
    const reason = await rejection(
      request,
      routes.find((route) => route.id === id),
      host,
    );
    if (!reason) return { status: 'recommended', suggested: id, rejected };
    rejected.push({ id, reason });
  }
  return { status: 'blocked', suggested: null, rejected };
}
