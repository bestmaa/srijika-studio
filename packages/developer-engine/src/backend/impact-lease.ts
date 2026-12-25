import { randomUUID } from 'node:crypto';
import { mkdir, rmdir } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { type SrijikaProjectFileSystem, sameFileIdentity } from '../project-filesystem.js';
import { cacheDirectory } from './impact-cache-storage.js';

const expiryMs = 60_000;

function exited(marker: string) {
  const match = /^([1-9]\d{0,9})-[a-f0-9-]{36}$/.exec(marker);
  if (!match || Number(match[1]) > 2147483647) return false;
  try {
    // Signal zero only tests whether the local process exists.
    process.kill(Number(match[1]), 0);
    return false;
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'ESRCH';
  }
}

// A stale contender can only remove the unique marker of a dead process.
// An empty-directory removal cannot delete another writer's populated lock.
async function recover(fs: SrijikaProjectFileSystem, name: string) {
  const owner = await fs.inspectDirectory(name);
  if (Date.now() - owner.mtimeMs <= expiryMs) return false;
  const [entry] = await fs.readDirectory(name, { maximumEntries: 1 });
  const current = await fs.inspectDirectory(name);
  if (!sameFileIdentity(owner, current) || owner.mtimeMs !== current.mtimeMs) return false;
  if (entry) {
    if (!entry.isDirectory() || !exited(entry.name)) return false;
    await rmdir(fs.resolve(name + '/' + entry.name));
  }
  await rmdir(fs.resolve(name));
  return true;
}

export async function reserveSummaries(project: string, waitMs = 1500) {
  if (!/^[a-f0-9]{64}$/.test(project)) throw new Error('Invalid project cache key.');
  const { fs } = await cacheDirectory(true);
  const name = project + '.lock';
  const path = fs.resolve(name);
  const start = performance.now();
  let waited = false,
    recovered = false;
  for (;;) {
    try {
      await mkdir(path, { mode: 0o700 });
      break;
    } catch (error) {
      if (!(error instanceof Error && 'code' in error)) throw error;
      const pendingRemoval =
        process.platform === 'win32' && (error.code === 'EPERM' || error.code === 'EACCES');
      if (error.code !== 'EEXIST' && !pendingRemoval) throw error;
      waited = true;
      if (await recover(fs, name).catch(() => false)) recovered = true;
      if (performance.now() - start >= waitMs) return;
      await sleep(15);
    }
  }
  const marker = process.pid + '-' + randomUUID();
  const claim = fs.resolve(name + '/' + marker);
  await fs.inspectDirectory(name);
  await mkdir(claim, { mode: 0o700 });
  const held = async () => {
    const entries = await fs.readDirectory(name, { maximumEntries: 1 }).catch(() => []);
    return entries[0]?.name === marker && entries[0].isDirectory();
  };
  const release = async () => {
    const removed = await rmdir(claim).then(
      () => true,
      () => false,
    );
    if (removed) await rmdir(path).catch(() => undefined);
  };
  if (!(await held())) {
    await release();
    return;
  }
  return {
    state: recovered
      ? ('recovered' as const)
      : waited
        ? ('waited' as const)
        : ('acquired' as const),
    held,
    release,
  };
}
