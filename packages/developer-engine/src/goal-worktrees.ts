import { mkdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { digest } from './backend/impact.js';
import { authorizedWorktree } from './build-worktree.js';
import {
  artifactStore,
  projectIdentity,
  exists,
  withArtifactLease,
  type FS,
} from './artifact-store.js';
import { storagePreflight } from './artifact-preflight.js';
import { availableBytes, storagePolicy } from './artifact-policy.js';
import { publish } from './artifact-journal.js';
import { SrijikaProjectFileSystem } from './project-filesystem.js';
import { listClaims } from './project-claims.js';
import { oid, git, commitTree, verifyPrimary, dirty, cleanCheckout } from './goal-git.js';

export interface GoalWorktreeRequest {
  goal: string;
  owner: string;
  claimId: string;
  commit: string;
  revision: string;
}
type Session = {
  version: 1;
  id: string;
  project: string;
  goal: string;
  owner: string;
  commit: string;
  revision: string;
  checkout: string;
  compact?: boolean;
  scope: string;
  phase: 'creating' | 'ready' | 'removing' | 'removed' | 'detached';
};
const guard = 'active-worktree.json';
const receipt = (id: string) => 'worktree-' + id + '.json';
// Git for Windows limits the administrative path even with long path handling.
// Only shorten the directory name. Creation is exclusive and the session retains the full ID.
const directory = (id: string, compact = false) => 'tree-' + (compact ? id.slice(0, 32) : id);
const scratch = (id: string) => 'scratch-' + id;
const invalid = 'Invalid or unowned worktree. Preserve the checkout and review local state.';

function checkId(id: string) {
  if (!/^[a-f0-9]{64}$/.test(id)) throw new Error('Use the full claim ID.');
}

async function read(fs: FS, store: FS, id: string) {
  checkId(id);
  const file = receipt(id);
  const stat = await store.inspectRegularFile(file);
  if (
    stat.nlink !== 1 ||
    (process.platform !== 'win32' && (stat.uid !== process.getuid?.() || stat.mode & 0o077))
  )
    throw new Error(invalid);
  const row = JSON.parse((await store.readText(file, 4096)).source) as Session;
  if (
    row.version !== 1 ||
    (row.compact !== undefined && typeof row.compact !== 'boolean') ||
    row.id !== id ||
    row.project !== (await projectIdentity(fs)) ||
    !oid(row.commit) ||
    ![row.scope, row.revision, row.checkout].every(
      (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value),
    ) ||
    !['creating', 'ready', 'removing', 'removed', 'detached'].includes(row.phase) ||
    ![row.owner, row.goal].every((v) => typeof v === 'string' && /^[a-z0-9_.-]{1,64}$/.test(v))
  )
    throw new Error(invalid);
  return row;
}

function scopeKey(claim: { path: string; symbol?: string; generated: boolean }) {
  return digest(
    JSON.stringify([claim.path.normalize('NFC').toLowerCase(), claim.symbol, claim.generated]),
  );
}

async function review(fs: FS, request: GoalWorktreeRequest) {
  const { claimId: id, owner, goal, commit, revision } = request;
  checkId(id);
  await verifyPrimary(fs);
  const claims = await listClaims(fs.root);
  const active = claims.claims.find((c) => c.id === id);
  if (
    !active ||
    !active.local ||
    active.mode !== 'write' ||
    active.path === '[withheld]' ||
    active.owner !== owner ||
    active.goal !== goal ||
    active.base !== revision ||
    active.stale ||
    active.expires <= Date.now()
  )
    throw new Error('Choose an active write claim on this goal and source revision.');
  const { files, bytes } = await commitTree(fs, commit);
  const estimate = bytes + files.size * 4096 + 1048576;
  await storagePreflight(fs.root, estimate);
  const project = await projectIdentity(fs);
  const plan = {
    id,
    goal,
    owner,
    revision,
    commit,
    trackedFiles: files.size,
    bytes,
    estimate,
    originalHead: (await git(fs, 'rev-parse', 'HEAD')).trim(),
    originalDirty: await dirty(fs),
  };
  const review = digest(JSON.stringify([project, plan, active]));
  return { plan, review, project, scope: scopeKey(active) };
}

async function attach(fs: FS, id: string) {
  const state = await artifactStore(fs, true);
  if (!state) throw new Error(invalid);
  if (await exists(state, guard)) {
    if ((await state.readText(guard, 256)).source !== JSON.stringify({ id }))
      throw new Error(invalid);
  } else await publish(state, guard, { id });
}

async function openTree(fs: FS, store: FS, row: Session) {
  const tree = await authorizedWorktree(fs.root, store.resolve(directory(row.id, row.compact)));
  if ((await projectIdentity(tree)) !== row.checkout) throw new Error(invalid);
  return tree;
}

function environment(store: FS, id: string) {
  const dir = store.resolve(scratch(id));
  return {
    XDG_CACHE_HOME: dir,
    CARGO_TARGET_DIR: join(dir, 'cargo'),
    npm_config_cache: join(dir, 'npm'),
    GOCACHE: join(dir, 'go'),
    PIP_CACHE_DIR: join(dir, 'pip'),
    TMPDIR: dir,
    TMP: dir,
    TEMP: dir,
  };
}

export async function createGoalWorktree(
  root: string,
  request: GoalWorktreeRequest,
  approval?: string,
) {
  const fs = await SrijikaProjectFileSystem.open(root);
  const { plan, review: expected, project } = await review(fs, request);
  if (approval === undefined) return { created: false as const, review: expected, ...plan };
  if (approval !== expected)
    throw new Error('Review the current worktree plan before creating it.');
  const store = await artifactStore(fs, true);
  if (!store) throw new Error(invalid);
  const { id, owner, goal, commit, revision } = plan;
  return withArtifactLease(store, receipt(id), async () => {
    const current = await review(fs, request);
    if (current.review !== approval || (await exists(store, receipt(id))))
      throw new Error('Worktree session exists or the plan changed.');
    if (
      (await availableBytes(store.root)) <=
      plan.estimate + ((await storagePolicy(fs)).minFreeBytes ?? 0)
    )
      throw new Error('Insufficient free space for the checkout.');
    const compact = process.platform === 'win32';
    const cwd = store.resolve(directory(id, compact));
    await mkdir(store.resolve(scratch(id)), { mode: 0o700 });
    await mkdir(cwd, { mode: 0o700 });
    const checkout = await projectIdentity(await SrijikaProjectFileSystem.open(cwd));
    const row: Session = {
      version: 1,
      id,
      project,
      owner,
      goal,
      commit,
      revision,
      checkout,
      compact,
      scope: current.scope,
      phase: 'creating',
    };
    await publish(store, receipt(id), row);
    await git(fs, 'worktree', 'add', '--detach', '--quiet', cwd, commit);
    const tree = await openTree(fs, store, row);
    await attach(tree, id);
    if (!(await cleanCheckout(tree, commit)))
      throw new Error('Unexpected checkout content. Inspect worktree status.');
    await publish(store, receipt(id), { ...row, phase: 'ready' });
    return { created: true as const, id, cwd, env: environment(store, id), commit, goal, owner };
  });
}

async function inspect(fs: FS, store: FS, row: Session) {
  const { id, phase, commit } = row;
  const cwd = store.resolve(directory(id, row.compact));
  const active = (await listClaims(fs.root)).claims.some(
    (c) => c.id === id || (c.local && scopeKey(c) === row.scope),
  );
  const missing = !(await exists(store, directory(id, row.compact)));
  const registered = (await git(fs, 'worktree', 'list', '--porcelain', '-z'))
    .split('\0')
    .some((line) => line.replaceAll('\\', '/') === 'worktree ' + cwd.replaceAll('\\', '/'));
  if (!missing && registered) {
    const tree = await openTree(fs, store, row);
    const clean = await cleanCheckout(tree, commit);
    return { id, phase, active, missing, registered, clean, cwd, env: environment(store, id) };
  }
  return { id, phase, active, missing, registered, clean: false, cwd };
}

async function session(root: string, id: string) {
  checkId(id);
  const fs = await SrijikaProjectFileSystem.open(root);
  await verifyPrimary(fs);
  const store = await artifactStore(fs);
  if (!store || !(await exists(store, receipt(id)))) throw new Error(invalid);
  const row = await read(fs, store, id);
  if (row.phase === 'removed' || row.phase === 'detached')
    throw new Error('This worktree is no longer managed.');
  return { fs, store, row };
}

export async function goalWorktreeStatus(root: string, id: string) {
  const { fs, store, row } = await session(root, id);
  return inspect(fs, store, row);
}

export async function reviewGoalWorktree(
  root: string,
  id: string,
  action: 'remove' | 'detach' | 'reconcile',
  approval?: string,
) {
  const { fs, store, row } = await session(root, id);
  const preview = async () => {
    const current = await read(fs, store, id);
    if (JSON.stringify(current) !== JSON.stringify(row)) throw new Error(invalid);
    const status = await inspect(fs, store, row);
    if (action === 'detach' && status.active)
      throw new Error('Release the claim before detaching the worktree.');
    if (action === 'remove' && (status.active || !status.clean || row.phase !== 'ready'))
      throw new Error(
        'Removal requires a clean, detached, released worktree. Keep edits or detach the session.',
      );
    if (
      action === 'reconcile' &&
      (row.phase === 'ready' || !(status.clean || (status.missing && !status.registered)))
    )
      throw new Error('Preserve pending edits. Detach or inspect the interrupted worktree.');
    if (!['remove', 'detach', 'reconcile'].includes(action)) throw new Error(invalid);
    return { action, ...status, review: digest(JSON.stringify([action, row, status])) };
  };
  if (approval === undefined) return { applied: false as const, ...(await preview()) };
  return withArtifactLease(store, receipt(id), async () => {
    const plan = await preview();
    if (plan.review !== approval) throw new Error('Worktree changed. Review the operation again.');
    let phase: Session['phase'];
    if (action === 'remove') {
      await publish(store, receipt(id), { ...row, phase: 'removing' });
      const tree = await openTree(fs, store, row);
      if (!(await cleanCheckout(tree, row.commit)))
        throw new Error('Preserve changed worktree files.');
      await git(fs, 'worktree', 'remove', tree.root);
      phase = 'removed';
    } else if (action === 'detach') {
      if (!plan.missing && plan.registered) {
        const tree = await openTree(fs, store, row);
        const state = await artifactStore(tree);
        if (state && (await exists(state, guard))) {
          if ((await state.readText(guard, 256)).source !== JSON.stringify({ id }))
            throw new Error(invalid);
          await unlink(state.resolve(guard));
        }
      }
      phase = 'detached';
    } else {
      if (!plan.missing) await attach(await openTree(fs, store, row), id);
      phase = plan.missing ? 'removed' : 'ready';
    }
    await publish(store, receipt(id), { ...row, phase });
    return { applied: true as const, id, phase };
  });
}
