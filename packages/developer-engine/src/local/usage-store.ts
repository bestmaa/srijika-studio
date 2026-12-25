import { createHash, randomUUID } from 'node:crypto';
import { constants, type Stats } from 'node:fs';
import { lstat, mkdir, open, rmdir, unlink, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { SrijikaProjectFileSystem, sameFileIdentity } from '../project-filesystem.js';

export const tasks = ['context', 'graph', 'implementation', 'review', 'tests', 'build'] as const;
export type Task = (typeof tasks)[number];
const counts = ['bytes', 'elapsedMs', 'parsed', 'reused', 'input', 'cached', 'output'] as const;
const tags = ['provider', 'model', 'feature'] as const;
const extra = ['requestHash', 'reasoning', 'totalInput', 'reportedUSD', ...tags];
export type Sample = { at: number; task: Task } & Record<(typeof counts)[number], number | null> &
  Partial<Record<(typeof tags)[number], string>> & {
    requestHash?: string;
    reasoning?: number;
    totalInput?: number;
    reportedUSD?: number;
  };
export function usageTag(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(value))
    throw new Error('Use a short provider, model or feature label without spaces or paths.');
  return value;
}
export function validCount(value: unknown): value is number {
  return (
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 100000000000
  );
}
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
  const cost = row['reportedUSD'];
  const hash = row['requestHash'];
  const total = row['totalInput'];
  const reasoning = row['reasoning'];
  const output = row['output'];
  const input = row['input'];
  const cached = row['cached'];
  const allowed = new Set(['at', 'task', ...counts, ...extra]);
  return (
    Object.keys(row).every((key) => allowed.has(key)) &&
    tasks.some((task) => task === row['task']) &&
    typeof at === 'number' &&
    Number.isSafeInteger(at) &&
    at >= 0 &&
    at <= 8640000000000000 &&
    counts.every((key) => row[key] === null || validCount(row[key])) &&
    tags.every((key) => !(key in row) || usageTag(row[key]) === row[key]) &&
    (hash === undefined ||
      (typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash) && !!row['provider'])) &&
    (cost === undefined ||
      (typeof cost === 'number' && Number.isFinite(cost) && cost >= 0 && cost <= 1000000)) &&
    (reasoning === undefined ||
      (validCount(reasoning) && validCount(output) && reasoning <= output)) &&
    (total === undefined ||
      (validCount(total) &&
        ((input === null && cached === null) ||
          (validCount(input) && validCount(cached) && total === input + cached))))
  );
}

function privateAccess(stats: Stats) {
  if (process.platform !== 'win32' && (stats.uid !== process.getuid?.() || stats.mode & 0o077))
    throw new Error('Use a private usage directory and file.');
  if (!stats.isDirectory() && (!stats.isFile() || stats.nlink !== 1))
    throw new Error('Usage storage requires an unlinked regular file.');
}

async function checkStateLocation(root: string, base: string, file: string) {
  const path = relative(root, file);
  if (!isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep))
    throw new Error('Keep the local usage preference outside the selected project.');
  for (let dir = base; ; dir = dirname(dir)) {
    for (const marker of ['.git', 'srijika.workspace.json']) {
      const entry = await lstat(join(dir, marker)).catch((error: unknown) => {
        if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
      });
      if (entry) throw new Error('Choose a local state directory outside a checkout or workspace.');
    }
    if (dirname(dir) === dir) return;
  }
}

async function storage(root: string, create: boolean, preference = false) {
  const project = await SrijikaProjectFileSystem.open(root);
  const name =
    createHash('sha256').update(project.root).digest('hex') +
    (preference ? '.opt-in.json' : '.jsonl');
  const base = process.env['XDG_STATE_HOME'] || homedir();
  if (!isAbsolute(base)) throw new Error('Use an absolute local state directory.');
  const fs = await SrijikaProjectFileSystem.open(base);
  const file = directory + '/' + name;
  if (preference && create) await checkStateLocation(project.root, fs.root, fs.resolve(file));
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

export async function usagePreference(root: string, enabled?: boolean) {
  const project = await SrijikaProjectFileSystem.open(root);
  const store = await storage(project.root, enabled === true, true);
  if (!store) return false;
  const { fs, file } = store;
  const path = fs.resolve(file);
  if (enabled === undefined) await checkStateLocation(project.root, fs.root, path);
  const stats = await project.inspectDirectory(project.root);
  const identity = createHash('sha256')
    .update(JSON.stringify([project.root, stats.dev, stats.ino, stats.birthtimeMs]))
    .digest('hex');
  const content = JSON.stringify({ version: 1, identity }) + '\n';
  if (enabled === undefined) {
    return (await fs.readText(file, 256)).source === content;
  }
  // A disable waits for in-flight writes. A queued writer rechecks the
  // preference under this same history lock before appending any counters.
  return withWriter(
    path.replace(/\.opt-in\.json$/, '.jsonl'),
    async () => {
      privateAccess(await fs.inspectDirectory(directory));
      if (await fs.isRegularFile(file)) {
        privateAccess(await fs.inspectRegularFile(file));
        if (!enabled) await unlink(path);
      }
      if (enabled) {
        const temp = fs.resolve(directory + '/' + randomUUID() + '.tmp');
        await writeFile(temp, content, { flag: 'wx', mode: 0o600 });
        try {
          privateAccess(await fs.inspectDirectory(directory));
          await rename(temp, path);
        } finally {
          await unlink(temp).catch(() => undefined);
        }
      }
      return enabled;
    },
    'Usage preference',
  );
}

export async function saveUsage(root: string, row: Sample, automatic = false) {
  if (!valid(row)) throw new Error('Invalid usage counters.');
  const store = await storage(root, true);
  if (!store) throw new Error('Usage storage unavailable.');
  const { fs, file } = store;
  const path = fs.resolve(file);
  return withWriter(path, async () => {
    if (automatic && !(await usagePreference(root))) return false;
    return appendUsage(path, row);
  });
}

async function appendUsage(path: string, row: Sample) {
  const handle = await open(
    path,
    constants.O_RDWR |
      constants.O_APPEND |
      constants.O_CREAT |
      (constants.O_NOFOLLOW ?? 0) |
      (constants.O_NONBLOCK ?? 0),
    0o600,
  );
  try {
    const stats = await handle.stat();
    privateAccess(stats);
    if (stats.size > maxBytes) throw new Error('Usage history exceeds its size limit.');
    if (row.requestHash && stats.size) {
      const previous = parseHistory(await handle.readFile('utf8')).find(
        (item) => item.requestHash === row.requestHash,
      );
      if (previous) {
        assertSameMeasurement(previous, row);
        return false;
      }
    }
    const body = JSON.stringify(row) + '\n';
    if (stats.size + Buffer.byteLength(body) > maxBytes)
      throw new Error('Usage history is full. Export it and run usage clear.');
    await handle.writeFile(body);
    return true;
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
  return parseHistory(source);
}

export function assertSameMeasurement(first: Sample, second: Sample) {
  for (const key of [
    'input',
    'cached',
    'totalInput',
    'output',
    'reasoning',
    'reportedUSD',
  ] as const) {
    if (first[key] !== second[key])
      throw new Error('Conflicting usage counters for a recorded response.');
  }
}

function parseHistory(source: string) {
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
