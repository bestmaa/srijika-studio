import { randomUUID } from 'node:crypto';
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { digest } from './impact.js';

// Only literal import spans, field digests and positions survive between inspections.
export type PropertySpan = [hash: string, start: number, end: number, line: number, column: number];
export type PackedSummary = [spans: number[][], properties: PropertySpan[]];
export type CacheRecords = Map<string, PackedSummary>;
const maxBytes = 8 * 1024 * 1024;
const hash = (item: unknown): item is string =>
  typeof item === 'string' && /^[a-f0-9]{64}$/.test(item);

const position = (n: unknown) =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= 524289;

function validEntry(value: unknown): value is [string, PackedSummary] {
  if (!Array.isArray(value) || value.length !== 2 || !hash(value[0])) return false;
  const entry: unknown = value[1];
  if (!Array.isArray(entry) || entry.length !== 2) return false;
  const [spans, fields] = entry as unknown[];
  return (
    Array.isArray(spans) &&
    spans.length <= 65536 &&
    spans.every(
      (span: unknown) => Array.isArray(span) && span.length === 4 && span.every(position),
    ) &&
    Array.isArray(fields) &&
    fields.length <= 4096 &&
    fields.every(
      (field: unknown) =>
        Array.isArray(field) &&
        field.length === 5 &&
        hash(field[0]) &&
        field.slice(1).every(position),
    )
  );
}

function decode(source: string, project: string): CacheRecords {
  try {
    const data: unknown = JSON.parse(source);
    if (
      Array.isArray(data) &&
      data.length === 3 &&
      data[0] === project &&
      Array.isArray(data[2]) &&
      data[2].length <= 8192 &&
      data[2].every(validEntry) &&
      data[1] === digest(JSON.stringify(data[2]))
    )
      return new Map(data[2]);
  } catch {
    // Truncated or obsolete files are cold misses.
  }
  return new Map();
}

export async function cacheFile(project: string, clear: boolean) {
  const file = await privateCacheFile(project, clear);
  if (!file) return;
  return {
    records: decode(file.original, project),
    save(records: CacheRecords) {
      const entries = [...records];
      return file.save(JSON.stringify([project, digest(JSON.stringify(entries)), entries]));
    },
  };
}

export async function privateCacheFile(project: string, clear: boolean) {
  if (!/^(?:(?:go|delta|strict|session|report)-)?[a-f0-9]{64}$/u.test(project))
    throw new Error('Invalid project cache key.');
  const { fs, home, directory } = await cacheDirectory(!clear);
  return privateRecord(project, clear, fs, home, directory);
}

export async function cacheDirectory(create: boolean) {
  const base = process.env['XDG_CACHE_HOME'] || homedir();
  if (!isAbsolute(base)) throw new Error('Expected an absolute cache root.');
  const home = await SrijikaProjectFileSystem.open(base);
  const directory = '.srijika-graph-cache';
  const path = join(home.root, directory);
  if (create) {
    try {
      await mkdir(path, { mode: 0o700 });
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
    }
  }
  const stats = await home.inspectDirectory(directory);
  if (process.platform !== 'win32' && (stats.uid !== process.getuid?.() || stats.mode & 0o077))
    throw new Error('Graph cache directory must be private.');
  const fs = await SrijikaProjectFileSystem.open(path);
  return { fs, home, directory };
}

async function privateRecord(
  project: string,
  clear: boolean,
  fs: SrijikaProjectFileSystem,
  home: SrijikaProjectFileSystem,
  directory: string,
) {
  const name = project + '.json';
  const destination = fs.resolve(name);
  const exists = await fs.isRegularFile(name);
  if (clear) {
    if (exists) await unlink(destination);
    return;
  }
  const original =
    exists && (await fs.inspectRegularFile(name)).size <= maxBytes
      ? (await fs.readText(name, maxBytes)).source
      : '';
  return {
    original,
    async save(body: string) {
      if (body === original) return 'unchanged' as const;
      if (Buffer.byteLength(body) > maxBytes) return 'unavailable' as const;
      const tmp = fs.resolve(randomUUID() + '.tmp');
      await home.inspectDirectory(directory);
      await writeFile(tmp, body, { flag: 'wx', mode: 0o600 });
      try {
        await home.inspectDirectory(directory);
        await rename(tmp, destination);
      } catch (error) {
        await unlink(tmp).catch(() => undefined);
        throw error;
      }
      return 'saved' as const;
    },
  };
}
