import type { GoalProgressHost, GoalProgressNext, GoalProgressQuery } from './goal-progress.js';
import type { WorkScope } from './work-permissions.js';

export type DashboardCheckKind = 'build' | 'tests' | 'device' | 'integration';
export type DashboardCheckState =
  'verified' | 'failed' | 'stale' | 'blocked' | 'skipped' | 'unavailable';
export type DashboardCriterion = 'manual' | 'tested' | 'remaining' | 'stale' | 'cancelled';
export type DashboardOwnerKind =
  'feature' | 'slot' | 'part' | 'shared-ui' | 'shared-widget' | 'shared-capability' | 'outside';
export type DashboardCase = 'browser' | 'desktop' | 'mobile' | 'headless';
export interface DashboardAmounts {
  durationMs: number | null;
  tokens: number | null;
  costMicros: number | null;
}

export interface DashboardReceipt {
  scope: WorkScope;
  kind: DashboardCheckKind;
  state: Exclude<DashboardCheckState, 'stale' | 'unavailable'>;
  sequence: number;
  elapsedMs?: number;
  storageBytes?: number;
  checks?: number;
  failedChecks?: number;
  /**
   * Hash of the reviewed workload, device class, runtime configuration and measurement method.
   * A cohort can only represent comparable observations.
   */
  cohort?: { key: string; observation: string; runtime: DashboardCase; physical: boolean };
}

export interface DashboardIssueReceipt {
  scope: WorkScope;
  issueId: number;
  repository: string;
  number: number;
  state: 'open' | 'closed';
}

export interface GoalDashboardHost extends GoalProgressHost {
  /** Explicit project-wide read permission for aggregate storage in a scoped host. */
  projectScope?: WorkScope;
  /** Supply trusted local receipts. Omit to leave optional verification unavailable. */
  receipts?: (scope: WorkScope) => readonly DashboardReceipt[];
  /** Supply reviewed issue metadata already available locally. */
  issue?: (scope: WorkScope) => DashboardIssueReceipt | undefined;
  /** Fingerprint of the receipt and issue snapshot. Required when paging with these providers. */
  evidenceRevision?: () => string;
}

export interface GoalDashboardOptions extends GoalProgressQuery {
  includeIssueReferences?: boolean;
  includeStorage?: boolean;
  performanceGroup?: string;
}

export interface GoalDashboardRow {
  id: string;
  state:
    | 'queued'
    | 'active'
    | 'paused'
    | 'blocked'
    | 'failed'
    | 'cancelled'
    | 'verified'
    | 'stale'
    | 'unverified';
  stale: boolean;
  next: GoalProgressNext;
  criteria: DashboardCriterion[];
  ownership: {
    state: 'claimed' | 'unclaimed' | 'unknown';
    paths: number | null;
    kinds: DashboardOwnerKind[];
  };
  verification: Record<DashboardCheckKind, DashboardCheckState>;
  usage: { measured: DashboardAmounts; estimated: DashboardAmounts } | null;
  elapsedMs: number | null;
  storageBytes: number | null;
  failedChecks: number | null;
  errors: { kind: DashboardCheckKind; count: number }[];
  issue: { number: number; state: 'open' | 'closed' } | null;
}

export interface GoalDashboard {
  version: 1;
  revision: string;
  pageRevision: string;
  offset: number;
  nextOffset: number | null;
  totals: {
    goals: number;
    criteria: number;
    verified: number;
    manual: number;
    tested: number;
    remaining: number;
    stale: number;
    cancelled: number;
  };
  rows: GoalDashboardRow[];
  storage: { bytes: number; artifacts: number } | null;
  performance: {
    kind: DashboardCheckKind;
    runtime: DashboardCase;
    physical: boolean;
    samples: number;
    medianMs: number;
    p95Ms: number;
    maxMs: number;
  } | null;
}
