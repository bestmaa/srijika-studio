import { randomUUID } from 'node:crypto';
import { mkdir, rename, rmdir, unlink } from 'node:fs/promises';
import { digest } from './backend/impact.js';
import { disclosurePolicy } from './disclosure.js';
import { artifactInventory, scanArtifacts, type InventoryOptions } from './artifact-inventory.js';
import { audit, pending, publish, readCleanup, type Cleanup } from './artifact-journal.js';
import { availableBytes, storagePolicy } from './artifact-policy.js';
import { artifactProof, checkArtifactParents, verifyRemoval } from './artifact-proof.js';
import {
  artifactStore,
  exists,
  projectIdentity,
  receipt,
  withArtifactLease,
  type FS,
} from './artifact-store.js';
import { SrijikaProjectFileSystem } from './project-filesystem.js';

const stageRoot = (id: string) => '.srijika/recovery-' + id;
const slot = (row: Cleanup, i: number) => stageRoot(row.id) + '/' + i;
const changed = 'Cleanup evidence changed. Inspect artifacts status before continuing.';

function locked<T>(store: FS, paths: string[], operation: () => Promise<T>): Promise<T> {
  const names = ['storage', ...paths.slice().sort()];
  const next = (i: number): Promise<T> =>
    i === names.length ? operation() : withArtifactLease(store, names[i]!, () => next(i + 1));
  return next(0);
}

async function verifyStage(fs: FS, row: Cleanup) {
  const path = stageRoot(row.id);
  await fs.inspectDirectory(path);
  const stage = await SrijikaProjectFileSystem.open(fs.resolve(path));
  if ((await projectIdentity(stage)) !== row.stage) throw new Error(changed);
  return stage;
}

async function inspectSlot(fs: FS, store: FS, row: Cleanup, i: number) {
  const item = row.entries[i]!;
  const stage = slot(row, i);
  const path = item.directory;
  await verifyStage(fs, row);
  await checkArtifactParents(fs, path);
  const old = await receipt(store, path);
  if (
    !old ||
    old.project !== row.project ||
    old.proof !== item.proof ||
    old.lastUsed !== item.lastUsed
  )
    throw new Error(changed);
  const policy = await disclosurePolicy(fs.root);
  if (!policy.allowsPath(path) || !item.files.every((f) => policy.allowsPath(path + '/' + f.name)))
    throw new Error('Withheld cleanup entry.');
  const live = await exists(fs, path);
  const staged = await exists(fs, stage);
  const partial = row.phase === 'purging';
  if (partial && !staged && !live)
    return { directory: path, state: 'removed' as const, bytes: 0, files: [] };
  if (live === staged || (partial && live)) throw new Error(changed);
  const proof = await artifactProof(fs, live ? path : stage, policy, item.kind, partial);
  if (
    proof.directoryId !== item.directoryId ||
    (partial
      ? !proof.files.every((f) =>
          item.files.some(
            (old) =>
              old.name === f.name && old.identity === f.identity && old.content === f.content,
          ),
        )
      : proof.proof !== item.proof)
  )
    throw new Error(changed);
  return {
    directory: path,
    state: live ? ('live' as const) : ('staged' as const),
    bytes: proof.bytes,
    files: proof.files,
  };
}

async function status(fs: FS, store: FS, row: Cleanup) {
  const stage = await verifyStage(fs, row);
  const children = await stage.readDirectory('.', { maximumEntries: 512 });
  if (
    !children.every(
      (d) =>
        d.isDirectory() && /^(?:0|[1-9]\d*)$/.test(d.name) && Number(d.name) < row.entries.length,
    )
  )
    throw new Error(changed);
  const entries = [];
  for (let i = 0; i < row.entries.length; i++) entries.push(await inspectSlot(fs, store, row, i));
  const stagedBytes = entries.reduce(
    (n, item) => n + (item.state === 'staged' ? item.bytes : 0),
    0,
  );
  const settings = await storagePolicy(fs);
  const policy = await disclosurePolicy(fs.root);
  const review = digest(JSON.stringify([row, entries, settings.revision, policy.revision]));
  const eligible = row.entries.every(
    (e) =>
      !settings.exclude?.includes(e.directory) &&
      Date.now() - e.lastUsed >= (settings.minAgeDays ?? 0) * 86400000,
  );
  return {
    id: row.id,
    phase: row.phase,
    entries,
    stagedBytes,
    restoreReview: row.phase === 'purging' ? null : digest('restore' + review),
    purgeReview:
      eligible && entries.every((e) => e.state !== 'live') ? digest('purge' + review) : null,
  };
}

export async function artifactStatus(root: string) {
  const fs = await SrijikaProjectFileSystem.open(root);
  const store = await artifactStore(fs);
  if (!store || !(await exists(store, pending))) return { pending: false as const };
  return { pending: true as const, ...(await status(fs, store, await readCleanup(fs, store))) };
}

export async function stageArtifacts(
  root: string,
  revision: string,
  options: InventoryOptions = {},
) {
  const fs = await SrijikaProjectFileSystem.open(root);
  const store = await artifactStore(fs);
  const initial = await artifactInventory(root, options);
  if (!store || initial.revision !== revision || !initial.selected.length)
    throw new Error('Repeat the preview for a current nonempty selection.');
  return locked(store, initial.selected, async () => {
    if (await exists(store, pending)) throw new Error('Finish the pending cleanup first.');
    const before = await availableBytes(fs.root);
    const selected = new Set(initial.selected);
    const current = await scanArtifacts(root, options, selected);
    if (current.revision !== revision) throw new Error('Repeat the preview after changes.');
    const id = randomUUID();
    const path = fs.resolve(stageRoot(id));
    await fs.inspectDirectory('.srijika');
    await mkdir(path, { mode: 0o700 });
    const stage = await SrijikaProjectFileSystem.open(path);
    const row: Cleanup = {
      id,
      project: await projectIdentity(fs),
      revision,
      created: Date.now(),
      stage: await projectIdentity(stage),
      phase: 'staging',
      entries: current.owned.filter((e) => selected.has(e.directory)),
    };
    await publish(store, pending, row);
    for (const [i, item] of row.entries.entries()) {
      if ((await inspectSlot(fs, store, row, i)).state !== 'live') throw new Error(changed);
      await rename(fs.resolve(item.directory), fs.resolve(slot(row, i)));
    }
    const result = await status(fs, store, row);
    const receipt = await audit(
      store,
      row,
      'stage',
      result.stagedBytes,
      (await availableBytes(fs.root)) - before,
    );
    return { ...result, receipt, removedBytes: 0 };
  });
}

export async function finishArtifacts(root: string, action: 'restore' | 'purge', approval: string) {
  const fs = await SrijikaProjectFileSystem.open(root);
  const store = await artifactStore(fs);
  if (!store || !(await exists(store, pending)))
    throw new Error('No pending cleanup in this project.');
  const previous = await readCleanup(fs, store);
  return locked(
    store,
    previous.entries.map((e) => e.directory),
    async () => {
      const row = await readCleanup(fs, store);
      if (previous.id !== row.id) throw new Error(changed);
      const before = await availableBytes(fs.root);
      const review = await status(fs, store, row);
      const expected = action === 'restore' ? review.restoreReview : review.purgeReview;
      if (!expected || expected !== approval || !['restore', 'purge'].includes(action))
        throw new Error(changed);
      if (action === 'purge') {
        row.phase = 'purging';
        await publish(store, pending, row);
      }
      let removedBytes = 0;
      for (const [i, item] of row.entries.entries()) {
        const current = await inspectSlot(fs, store, row, i);
        if (current.state !== 'staged') continue;
        const path = slot(row, i);
        if (action === 'restore') {
          await rename(fs.resolve(path), fs.resolve(item.directory));
          if ((await inspectSlot(fs, store, row, i)).state !== 'live') throw new Error(changed);
        } else {
          for (const file of current.files) {
            await verifyRemoval(fs, path, item.directoryId, file);
            await unlink(fs.resolve(path + '/' + file.name));
            removedBytes += file.bytes;
          }
          if ((await inspectSlot(fs, store, row, i)).files.length) throw new Error(changed);
          await rmdir(fs.resolve(path));
        }
      }
      const stage = await verifyStage(fs, row);
      if ((await stage.readDirectory('.')).length) throw new Error(changed);
      const freeDelta = (await availableBytes(fs.root)) - before;
      const receipt = await audit(store, row, action, review.stagedBytes, freeDelta);
      await unlink(store.resolve(pending));
      await rmdir(stage.root);
      return { action, id: row.id, receipt, removedBytes, freeDelta };
    },
  );
}
