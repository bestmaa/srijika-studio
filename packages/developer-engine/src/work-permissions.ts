import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';

const capabilities = ['read', 'write', 'test', 'network', 'release'] as const;
export type WorkCapability = (typeof capabilities)[number];

export interface WorkScope {
  root: string;
  task: string;
  revision: string;
}

type TaskScope = Pick<WorkScope, 'root' | 'task'>;

export interface WorkOperation {
  scope: WorkScope;
  capability: WorkCapability;
  action?: string;
  paths?: readonly string[];
  destination?: string;
  credential?: string;
  destructive?: boolean;
  external?: boolean;
  approval?: string;
}

export interface WorkGrant {
  scope: TaskScope;
  capability: WorkCapability;
  paths?: readonly string[];
  destinations?: readonly string[];
  credentials?: readonly string[];
  ttlMs?: number;
}

export type WorkPermissionReason =
  | 'invalid-scope'
  | 'path-denied'
  | 'grant-required'
  | 'credential-unavailable'
  | 'approval-required'
  | 'approval-expired'
  | 'revision-unavailable'
  | 'revision-changed'
  | 'operation-failed';

export type WorkPermissionDecision =
  | { allowed: true }
  | {
      allowed: false;
      reason: WorkPermissionReason;
    };

export interface WorkAuditEntry {
  sequence: number;
  at: number;
  capability: WorkCapability;
  outcome: 'denied' | 'completed' | 'failed';
  reason?: WorkPermissionReason;
}

type Awaitable<T> = T | Promise<T>;
export interface WorkPermissionOptions {
  now?: () => number;
  currentRevision?: (scope: TaskScope) => Awaitable<string | undefined>;
  hasCredential?: (reference: string, scope: TaskScope) => Awaitable<boolean>;
  resolveCredential?: (reference: string, scope: TaskScope) => Awaitable<string | undefined>;
  auditLimit?: number;
  auditTtlMs?: number;
}

export class WorkPermissionError extends Error {
  constructor(readonly reason: WorkPermissionReason) {
    super('Work permission denied: ' + reason + '.');
    this.name = 'WorkPermissionError';
  }
}

interface Grant extends WorkGrant {
  id: string;
  expiresAt: number;
  paths: readonly string[];
  destinations: readonly string[];
  credentials: readonly string[];
}

interface Approval {
  grant: string;
  binding: string;
  revision: string;
  expiresAt: number;
}

const atom = /^[A-Za-z0-9_][A-Za-z0-9_.:@/-]{0,127}$/u;
const isAtom = (value: unknown): value is string => typeof value === 'string' && atom.test(value);
const maxGrant = 60 * 60_000;
const maxApproval = 5 * 60_000;
const rootKey = (root: string) => (process.platform === 'win32' ? root.toLowerCase() : root);
const deny = (reason: WorkPermissionReason): never => {
  throw new WorkPermissionError(reason);
};

function ttl(value: number, maximum: number) {
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) deny('invalid-scope');
  return value;
}

function scopeKey(scope: TaskScope): TaskScope {
  try {
    if (!scope || !isAtom(scope.task) || typeof scope.root !== 'string' || !isAbsolute(scope.root))
      return deny('invalid-scope');
    const root = resolve(scope.root);
    if (dirname(root) === root) return deny('invalid-scope');
    const state = lstatSync(root);
    const real = realpathSync(root);
    if (!state.isDirectory() || state.isSymbolicLink() || rootKey(root) !== rootKey(real))
      return deny('invalid-scope');
    return { root: real, task: scope.task };
  } catch {
    return deny('invalid-scope');
  }
}

function sameScope(left: TaskScope, right: TaskScope) {
  return rootKey(left.root) === rootKey(right.root) && left.task === right.task;
}

function pathsAt(root: string, paths: readonly string[], allowMissing: boolean) {
  if (!Array.isArray(paths) || paths.length > 64) return deny('path-denied');
  const checked: string[] = [];
  for (const file of paths) {
    if (typeof file !== 'string') return deny('path-denied');
    if (file === '.') {
      checked.push(file);
      continue;
    }
    if (
      !file ||
      file.length > 1024 ||
      /[\\:\p{Cc}]/u.test(file) ||
      file.split('/').some((part) => !part || part === '.' || part === '..' || /[. ]$/u.test(part))
    )
      return deny('path-denied');
    const parts = file.split('/');
    let current = root;
    for (const [index, part] of parts.entries()) {
      current = resolve(current, part);
      try {
        const stat = lstatSync(current);
        if (
          stat.isSymbolicLink() ||
          (index < parts.length - 1
            ? !stat.isDirectory()
            : !(stat.isDirectory() || stat.isFile())) ||
          (stat.isFile() && stat.nlink !== 1)
        )
          return deny('path-denied');
      } catch (error) {
        if (allowMissing && error instanceof Error && 'code' in error && error.code === 'ENOENT')
          break;
        return deny('path-denied');
      }
    }
    checked.push(rootKey(file));
  }
  return [...new Set(checked)].sort();
}

function names(values: readonly string[] | undefined) {
  if (!values) return [];
  if (!Array.isArray(values) || values.length > 64 || !values.every(isAtom))
    return deny('invalid-scope');
  return [...new Set(values)];
}

function covers(grantPaths: readonly string[], requested: readonly string[]) {
  return requested.every((file) =>
    grantPaths.some((prefix) => prefix === '.' || prefix === file || file.startsWith(prefix + '/')),
  );
}

function external(op: WorkOperation) {
  return op.external || op.capability === 'network' || op.capability === 'release';
}

function needsApproval(op: WorkOperation) {
  return !!op.destructive || external(op);
}

function operationKey(operation: WorkOperation): WorkOperation {
  const scope = { ...scopeKey(operation.scope), revision: operation.scope.revision };
  if (
    !isAtom(scope.revision) ||
    !capabilities.includes(operation.capability) ||
    (operation.action !== undefined && !isAtom(operation.action)) ||
    (operation.credential !== undefined && !isAtom(operation.credential)) ||
    (operation.destination !== undefined && !isAtom(operation.destination))
  )
    return deny('invalid-scope');
  if (external(operation) && !operation.destination) return deny('grant-required');
  const fileWork = ['read', 'write', 'test'].includes(operation.capability);
  if (operation.capability === 'write' && !operation.paths?.length) return deny('path-denied');
  const paths = pathsAt(
    scope.root,
    operation.paths ?? (fileWork ? ['.'] : []),
    operation.capability === 'write',
  );
  if (fileWork && !paths.length) return deny('path-denied');
  return { ...operation, scope, paths };
}

function binding(operation: WorkOperation, grant: Grant) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        grant.id,
        operation.scope,
        operation.capability,
        operation.action,
        operation.paths,
        operation.destination,
        operation.credential,
        !!operation.destructive,
        !!external(operation),
      ]),
    )
    .digest('hex');
}

function toError(error: unknown) {
  return error instanceof WorkPermissionError ? error : new WorkPermissionError('operation-failed');
}

/** Host-owned ephemeral grants. This factory is not exposed as a project capability. */
export function createWorkPermissions(options: WorkPermissionOptions = {}) {
  const now = options.now ?? Date.now;
  const auditLimit = ttl(options.auditLimit ?? 128, 1024);
  const auditTtl = ttl(options.auditTtlMs ?? maxGrant, 24 * maxGrant);
  const audit: WorkAuditEntry[] = [];
  const grants = new Map<string, Grant>();
  const approvals = new Map<string, Approval>();
  let sequence = 0;

  function prune() {
    const at = now();
    for (const [id, grant] of grants) if (grant.expiresAt <= at) grants.delete(id);
    // Keep an expired approval long enough to report expiry explicitly.
    for (const [id, approval] of approvals)
      if (!grants.has(approval.grant) || approval.expiresAt + maxApproval <= at)
        approvals.delete(id);
  }

  function record(
    capability: WorkCapability,
    outcome: WorkAuditEntry['outcome'],
    reason?: WorkPermissionReason,
  ) {
    if (!capabilities.includes(capability)) return;
    audit.push({ sequence: ++sequence, at: now(), capability, outcome, ...(reason && { reason }) });
    if (audit.length > auditLimit) audit.splice(0, audit.length - auditLimit);
  }

  function pick(operation: WorkOperation) {
    prune();
    // A credential reference is a host lookup key, never a credential value.
    const scoped = [...grants.values()].filter((grant) => sameScope(grant.scope, operation.scope));
    if (
      external(operation) &&
      operation.paths?.length &&
      !scoped.some((grant) => grant.capability === 'read' && covers(grant.paths, operation.paths!))
    )
      return deny('path-denied');
    const approval = operation.approval ? approvals.get(operation.approval) : undefined;
    const candidates = scoped.filter(
      (grant) =>
        grant.capability === operation.capability && (!approval || grant.id === approval.grant),
    );
    if (!candidates.length) return deny('grant-required');
    const withPaths = candidates.filter((grant) => covers(grant.paths, operation.paths ?? []));
    if (!withPaths.length) return deny('path-denied');
    const withDestination = withPaths.filter(
      (grant) => !operation.destination || grant.destinations.includes(operation.destination),
    );
    if (!withDestination.length) return deny('grant-required');
    const grant = withDestination.find(
      (candidate) => !operation.credential || candidate.credentials.includes(operation.credential),
    );
    if (!grant) return deny('credential-unavailable');
    return grant;
  }

  function verifyApproval(operation: WorkOperation, grant: Grant) {
    if (!needsApproval(operation)) return;
    const approved = operation.approval ? approvals.get(operation.approval) : undefined;
    if (!approved) return deny('approval-required');
    if (approved.expiresAt <= now()) return deny('approval-expired');
    if (approved.binding !== binding(operation, grant)) return deny('approval-required');
  }

  async function verifyRevision(operation: WorkOperation) {
    if (!options.currentRevision) {
      if (needsApproval(operation)) deny('revision-unavailable');
      return;
    }
    const { root, task } = operation.scope;
    const latest = await Promise.resolve()
      .then(() => options.currentRevision?.({ root, task }))
      .catch(() => undefined);
    if (!isAtom(latest)) deny('revision-unavailable');
    for (const [id, approval] of approvals) {
      const grant = grants.get(approval.grant);
      if (grant && sameScope(grant.scope, operation.scope) && approval.revision !== latest)
        approvals.delete(id);
    }
    if (latest !== operation.scope.revision) deny('revision-changed');
  }

  async function credentialAvailable(operation: WorkOperation) {
    if (!operation.credential) return;
    const reference = operation.credential;
    const available = await Promise.resolve()
      .then(() => options.hasCredential?.(reference, operation.scope))
      .catch(() => false);
    if (!options.resolveCredential || !available) deny('credential-unavailable');
  }

  async function authorize(operation: WorkOperation, approving: boolean) {
    const normalized = operationKey(operation);
    const grant = pick(normalized);
    if (!approving) verifyApproval(normalized, grant);
    await credentialAvailable(normalized);
    await verifyRevision(normalized);
    // Re-open scope and paths after host calls and check revocation/expiry again.
    const current = operationKey(normalized);
    const latest = pick(current);
    if (grant.id !== latest.id) deny('grant-required');
    if (!approving) verifyApproval(current, latest);
    return current;
  }

  return {
    grant(request: WorkGrant) {
      prune();
      const scope = scopeKey(request.scope);
      if (grants.size >= 128 || !capabilities.includes(request.capability)) deny('invalid-scope');
      const id = randomUUID();
      grants.set(id, {
        scope,
        capability: request.capability,
        id,
        expiresAt: now() + ttl(request.ttlMs ?? 15 * 60_000, maxGrant),
        paths: pathsAt(scope.root, request.paths ?? [], request.capability === 'write'),
        destinations: names(request.destinations),
        credentials: names(request.credentials),
      });
      return id;
    },

    revoke(id: string) {
      const revoked = grants.delete(id);
      for (const [key, approval] of approvals) if (approval.grant === id) approvals.delete(key);
      return revoked;
    },

    async approve(operation: WorkOperation, ttlMs = 60_000) {
      if (operation.approval || !needsApproval(operation)) return deny('invalid-scope');
      const lifetime = ttl(ttlMs, maxApproval);
      if (approvals.size >= 128) prune();
      if (approvals.size >= 128) return deny('approval-required');
      const checked = await authorize(operation, true);
      if (approvals.size >= 128) return deny('approval-required');
      const grant = pick(checked);
      const id = randomUUID();
      approvals.set(id, {
        grant: grant.id,
        binding: binding(checked, grant),
        revision: checked.scope.revision,
        expiresAt: Math.min(grant.expiresAt, now() + lifetime),
      });
      return id;
    },

    async check(operation: WorkOperation): Promise<WorkPermissionDecision> {
      try {
        await authorize(operation, false);
        return { allowed: true };
      } catch (error) {
        return { allowed: false, reason: toError(error).reason };
      }
    },

    async execute<T>(
      operation: WorkOperation,
      work: (credential?: string) => Awaitable<T>,
    ): Promise<T> {
      let checked: WorkOperation;
      let credential: string | undefined;
      try {
        checked = await authorize(operation, false);
        if (checked.credential) {
          credential = await Promise.resolve()
            .then(() => options.resolveCredential?.(checked.credential!, checked.scope))
            .catch(() => undefined);
          if (!credential) deny('credential-unavailable');
          await verifyRevision(checked);
        }
        checked = operationKey(checked);
        verifyApproval(checked, pick(checked));
        if (needsApproval(checked) && checked.approval) approvals.delete(checked.approval);
      } catch (error) {
        const denied = toError(error);
        record(operation.capability, 'denied', denied.reason);
        throw denied;
      }
      try {
        const result = await work(credential);
        record(checked.capability, 'completed');
        return result;
      } catch {
        record(checked.capability, 'failed', 'operation-failed');
        return deny('operation-failed');
      }
    },

    audit() {
      const at = now();
      return audit.filter((entry) => at - entry.at < auditTtl).map((entry) => ({ ...entry }));
    },

    clearAudit() {
      audit.length = 0;
    },
  };
}

export type WorkPermissions = ReturnType<typeof createWorkPermissions>;

export interface WorkSession {
  boundary: WorkPermissions;
  scope: () => Awaitable<WorkScope>;
}

/** The current query registry reads entire projects, including during planning. */
export function authorizeWorkQuery(session: WorkSession) {
  return async <T>(
    operation: { root: string; capability: string },
    work: () => Promise<T>,
  ): Promise<T> => {
    const scope = await session.scope();
    if (!sameScope(scopeKey(scope), scopeKey({ root: operation.root, task: scope.task })))
      return deny('invalid-scope');
    return session.boundary.execute(
      { scope, capability: 'read', action: operation.capability, paths: ['.'] },
      work,
    );
  };
}
