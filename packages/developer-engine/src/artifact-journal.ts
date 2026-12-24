import { randomUUID } from 'node:crypto';
import { open, rename, unlink } from 'node:fs/promises';
import { digest } from './backend/impact.js';
import { type artifactInventory } from './artifact-inventory.js';
import { artifactKind, projectIdentity, type FS } from './artifact-store.js';

export const pending = 'cleanup.json';
type Output = Awaited<ReturnType<typeof artifactInventory>>['owned'][number];
export interface Cleanup {
  id: string;
  project: string;
  revision: string;
  stage: string;
  phase: 'staging' | 'purging';
  created: number;
  entries: Output[];
}

async function verifyPrivate(store: FS, file: string) {
  const stat = await store.inspectRegularFile(file);
  if (
    stat.nlink !== 1 ||
    (process.platform !== 'win32' && (stat.uid !== process.getuid?.() || stat.mode & 0o077))
  )
    throw new Error('Use private cleanup receipts.');
}

export async function publish(store: FS, file: string, value: unknown) {
  const temp = store.resolve(randomUUID() + '.tmp');
  const handle = await open(temp, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(JSON.stringify(value));
      await handle.sync();
    } finally {
      await handle.close();
    }
    await store.inspectDirectory('.');
    if (await store.isRegularFile(file)) await verifyPrivate(store, file);
    await rename(temp, store.resolve(file));
  } catch (error) {
    await unlink(temp).catch(() => undefined);
    throw error;
  }
}

export async function readCleanup(fs: FS, store: FS) {
  await verifyPrivate(store, pending);
  const row = JSON.parse((await store.readText(pending, 4 * 1024 * 1024)).source) as Cleanup;
  if (
    !row ||
    row.project !== (await projectIdentity(fs)) ||
    typeof row.id !== 'string' ||
    !/^[a-f0-9-]{36}$/.test(row.id) ||
    !['staging', 'purging'].includes(row.phase) ||
    !Array.isArray(row.entries) ||
    !row.entries.length ||
    row.entries.length > 512 ||
    !row.entries.every(
      (entry) =>
        artifactKind(entry.directory) === entry.kind &&
        entry.reproducible &&
        !entry.excluded &&
        Array.isArray(entry.files),
    ) ||
    new Set(row.entries.map((e) => e.directory)).size !== row.entries.length
  )
    throw new Error('Invalid project cleanup receipt.');
  return row;
}

export async function audit(
  store: FS,
  row: Cleanup,
  action: 'stage' | 'purge' | 'restore',
  bytes: number,
  freeDelta: number,
) {
  const result = {
    version: 1,
    id: row.id,
    project: row.project,
    revision: row.revision,
    action,
    at: Date.now(),
    bytes,
    freeDelta,
    outputs: row.entries.map((e) => ({ directory: e.directory, proof: e.proof, bytes: e.bytes })),
  };
  const receipt = digest(JSON.stringify(result));
  await publish(store, 'audit-' + receipt + '.json', result);
  return receipt;
}
