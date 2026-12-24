import { randomUUID } from 'node:crypto';
import { lstat, mkdir, open, rename, rmdir, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, relative, sep } from 'node:path';
import { digest } from './backend/impact.js';
import { SrijikaProjectFileSystem } from './project-filesystem.js';

export const base = '.srijika/artifacts';
export const kinds = ['web', 'cargo', 'test', 'cache'] as const;
export type ArtifactKind = (typeof kinds)[number];
export type FS = SrijikaProjectFileSystem;
const state = '.srijika-artifacts-v1';

export function artifactKind(directory: string) {
  const parts = directory.split('/');
  const kind = kinds.find((k) => k === parts[2]);
  if (
    !kind ||
    parts.length !== 4 ||
    !directory.startsWith(base + '/') ||
    !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(parts[3]!) ||
    /^(?:con|prn|aux|nul|com\d|lpt\d)$/i.test(parts[3]!)
  )
    throw new Error('Choose a dedicated artifact directory with a simple key.');
  return kind;
}

export function missing(error: unknown) {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

export async function exists(fs: FS, path: string) {
  try {
    await lstat(fs.resolve(path));
    return true;
  } catch (error) {
    if (missing(error)) return false;
    throw error;
  }
}

function privateState(stats: { uid: number; mode: number }) {
  if (process.platform !== 'win32' && (stats.uid !== process.getuid?.() || stats.mode & 0o077))
    throw new Error('Use private artifact state outside the project.');
}

export async function projectIdentity(fs: FS) {
  const stat = await lstat(fs.root, { bigint: true });
  if (!stat.isDirectory() || !stat.ino) throw new Error('Unverifiable project root.');
  return digest(
    JSON.stringify([fs.root, String(stat.dev), String(stat.ino), String(stat.birthtimeNs)]),
  );
}

export async function prepareDirectory(fs: FS, path: string) {
  try {
    await mkdir(fs.resolve(path), { mode: 0o700 });
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
  }
  return fs.inspectDirectory(path);
}

export async function artifactStore(fs: FS, create = false) {
  const root = process.env['XDG_STATE_HOME'] || homedir();
  if (!isAbsolute(root)) throw new Error('Choose an absolute local state directory.');
  const scope = state + '/' + (await projectIdentity(fs));
  try {
    const parent = await SrijikaProjectFileSystem.open(root);
    const inside = relative(fs.root, parent.resolve(state));
    if (!isAbsolute(inside) && inside !== '..' && !inside.startsWith('..' + sep))
      throw new Error('Keep artifact state outside the checkout.');
    for (const path of [state, scope])
      privateState(await (create ? prepareDirectory(parent, path) : parent.inspectDirectory(path)));
    return await SrijikaProjectFileSystem.open(parent.resolve(scope));
  } catch (error) {
    if (!create && missing(error)) return;
    throw error;
  }
}

const key = (directory: string) => digest(directory.toLowerCase());
export const leaseName = (directory: string) => key(directory) + '.lease';

export async function withArtifactLease<T>(
  store: FS,
  directory: string,
  callback: () => Promise<T>,
) {
  const lease = store.resolve(leaseName(directory));
  try {
    await mkdir(lease, { mode: 0o700 });
  } catch (error) {
    throw new Error('Artifact is busy or its lease is unavailable.', { cause: error });
  }
  try {
    return await callback();
  } finally {
    await rmdir(lease);
  }
}

export interface Receipt {
  version: 1;
  project: string;
  directory: string;
  kind: ArtifactKind;
  proof: string;
  lastUsed: number;
  bytes: number;
  reproducible: true;
}

export async function receipt(store: FS, directory: string) {
  const file = key(directory) + '.json';
  if (!(await store.isRegularFile(file))) return;
  const stat = await store.inspectRegularFile(file);
  privateState(stat);
  if (stat.nlink !== 1) throw new Error('Shared artifact receipt.');
  const row = JSON.parse((await store.readText(file, 4096)).source) as Receipt;
  if (
    row.version !== 1 ||
    row.directory !== directory ||
    row.kind !== artifactKind(directory) ||
    row.reproducible !== true ||
    !Number.isSafeInteger(row.lastUsed) ||
    row.lastUsed < 0 ||
    !Number.isSafeInteger(row.bytes) ||
    row.bytes < 0 ||
    typeof row.proof !== 'string' ||
    !/^[a-f0-9]{64}$/.test(row.proof)
  )
    throw new Error('Invalid artifact receipt.');
  return row;
}

export async function saveReceipt(store: FS, row: Receipt) {
  const file = key(row.directory) + '.json';
  const temp = store.resolve(randomUUID() + '.tmp');
  const handle = await open(temp, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(JSON.stringify(row));
      await handle.sync();
    } finally {
      await handle.close();
    }
    await store.inspectDirectory('.');
    await receipt(store, row.directory);
    await rename(temp, store.resolve(file));
  } catch (error) {
    await unlink(temp).catch(() => undefined);
    throw error;
  }
}
