import { createHash } from 'node:crypto';
import { constants, type Stats } from 'node:fs';
import { mkdir, open, rmdir, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { SrijikaProjectFileSystem, sameFileIdentity } from '../project-filesystem.js';

export const tasks = ['context', 'graph', 'implementation', 'review', 'tests', 'build'] as const;
export type Task = (typeof tasks)[number];
const counts = ['bytes', 'elapsedMs', 'parsed', 'reused', 'input', 'cached', 'output'] as const;
export type Sample = { at: number; task: Task } & Record<(typeof counts)[number], number | null>;
const directory = '.srijika-usage-v1';
const maxBytes = 2 * 1024 * 1024;

export function taskName(value: unknown) {
  const task = tasks.find((name) => name === value);
  if (!task) throw new Error('Choose a task from ' + tasks.join(', ') + '.');
  return task;
}

function valid(value: unknown): value is Sample {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  const at = row['at'];
  return (
    Object.keys(row).length === counts.length + 2 &&
    tasks.some((task) => task === row['task']) &&
    typeof at === 'number' &&
    Number.isSafeInteger(at) &&
    at >= 0 &&
    at <= 8640000000000000 &&
    counts.every((key) => {
      const n = row[key];
      return (
        n === null ||
        (typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= 100000000000)
      );
    })
  );
}

function privateAccess(stats: Stats) {
  if (process.platform !== 'win32' && (stats.uid !== process.getuid?.() || stats.mode & 0o077))
    throw new Error('Use a private usage directory and file.');
  if (!stats.isDirectory() && (!stats.isFile() || stats.nlink !== 1))
    throw new Error('Usage storage requires an unlinked regular file.');
}

async function storage(root: string, create: boolean) {
  const project = await SrijikaProjectFileSystem.open(root);
  const name = createHash('sha256').update(project.root).digest('hex') + '.jsonl';
  const base = process.env['XDG_STATE_HOME'] || homedir();
  if (!isAbsolute(base)) throw new Error('Use an absolute local state directory.');
  const fs = await SrijikaProjectFileSystem.open(base);
  const file = directory + '/' + name;
  if (create) {
    try {
      await mkdir(fs.resolve(directory), { mode: 0o700 });
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
    }
  }
  if (!create && !(await fs.isRegularFile(file))) return;
  privateAccess(await fs.inspectDirectory(directory));
  if (await fs.isRegularFile(file)) privateAccess(await fs.inspectRegularFile(file));
  return { fs, file };
}

// Only the writer that created the lock may remove it. Other CLI processes wait briefly.
export async function withWriter<T>(
  path: string,
  write: () => Promise<T>,
  label = 'Usage history',
) {
  const lock = path + '.lock';
  for (let attempt = 0; ; attempt++) {
    try {
      await mkdir(lock, { mode: 0o700 });
      break;
    } catch (error) {
      if (!(error instanceof Error && 'code' in error)) throw error;
      // Windows can deny recreation while removal of the previous lock is pending.
      const pendingRemoval =
        process.platform === 'win32' && (error.code === 'EPERM' || error.code === 'EACCES');
      if (error.code !== 'EEXIST' && !pendingRemoval) throw error;
      if (attempt >= 100) {
        if (pendingRemoval) throw error;
        throw new Error(label + ' is busy. Retry or inspect the project lock.', {
          cause: error,
        });
      }
      await sleep(10);
    }
  }
  try {
    return await write();
  } finally {
    await rmdir(lock);
  }
}

export async function saveUsage(root: string, row: Sample) {
  if (!valid(row)) throw new Error('Invalid usage counters.');
  const store = await storage(root, true);
  if (!store) throw new Error('Usage storage unavailable.');
  const { fs, file } = store;
  const path = fs.resolve(file);
  await withWriter(path, () => appendUsage(path, row));
}

async function appendUsage(path: string, row: Sample) {
  const handle = await open(
    path,
    constants.O_WRONLY |
      constants.O_APPEND |
      constants.O_CREAT |
      (constants.O_NOFOLLOW ?? 0) |
      (constants.O_NONBLOCK ?? 0),
    0o600,
  );
  try {
    const stats = await handle.stat();
    privateAccess(stats);
    const body = JSON.stringify(row) + '\n';
    if (stats.size + Buffer.byteLength(body) > maxBytes)
      throw new Error('Usage history is full. Export it and run usage clear.');
    await handle.writeFile(body);
  } finally {
    await handle.close();
  }
}

async function assertIdle(fs: SrijikaProjectFileSystem, file: string) {
  const lock = await fs.inspectDirectory(file + '.lock').catch((error: unknown) => {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
  });
  if (lock) throw new Error('Usage history is busy. Retry.');
}

export async function readUsage(root: string, clear = false): Promise<Sample[]> {
  const store = await storage(root, false);
  if (!store) return [];
  const { fs, file } = store;
  if (clear) {
    const path = fs.resolve(file);
    await withWriter(path, async () => {
      if (await fs.isRegularFile(file)) await unlink(path);
    });
    return [];
  }
  await assertIdle(fs, file);
  const before = await fs.inspectRegularFile(file);
  privateAccess(before);
  const { source } = await fs.readText(file, maxBytes);
  const after = await fs.inspectRegularFile(file);
  privateAccess(after);
  await assertIdle(fs, file);
  privateAccess(await fs.inspectDirectory(directory));
  if (!sameFileIdentity(before, after)) throw new Error('Usage history changed. Retry.');
  try {
    return source
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const record: unknown = JSON.parse(line);
        if (!valid(record)) throw new Error('Unexpected counters.');
        return record;
      });
  } catch {
    throw new Error('Invalid usage history. Clear this project with usage clear.');
  }
}
