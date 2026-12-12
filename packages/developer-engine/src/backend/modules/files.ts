import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, rename, rm, rmdir } from 'node:fs/promises';
import type { SrijikaProjectFileSystem } from '../../project-filesystem.js';

export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export type PlannedFile = {
  path: string;
  status: 'unchanged' | 'conflict' | 'create' | 'update';
  source: string;
  current: string | null;
  edited: boolean;
};

export async function readCurrent(fs: SrijikaProjectFileSystem, path: string) {
  return (await fs.isRegularFile(path)) ? (await fs.readText(path, 1024 * 1024)).source : undefined;
}

export async function describeFile(
  fs: SrijikaProjectFileSystem,
  path: string,
  source: string,
  prior: string | undefined,
): Promise<PlannedFile> {
  const value = await readCurrent(fs, path);
  const current = value === undefined ? null : digest(value);
  const edited = prior !== undefined && prior !== current;
  const status =
    prior === undefined
      ? current === null
        ? 'create'
        : 'conflict'
      : current === null
        ? 'conflict'
        : current === digest(source) || prior === digest(source)
          ? 'unchanged'
          : edited
            ? 'conflict'
            : 'update';
  return { path, status, source, current, edited };
}

export async function writePlan(fs: SrijikaProjectFileSystem, files: PlannedFile[]) {
  if (files.some((f) => f.status === 'conflict'))
    throw new Error('Resolve module conflicts before applying.');
  const undo: (() => Promise<void>)[] = [];
  const cleanup: string[] = [];
  try {
    for (const file of files) {
      if (file.status === 'unchanged') continue;
      const parts = file.path.split('/');
      for (let i = 1; i < parts.length; i++) {
        const path = parts.slice(0, i).join('/');
        const dir = fs.resolve(path);
        try {
          await mkdir(dir);
          undo.push(() => rmdir(dir));
        } catch (e) {
          if (!(e instanceof Error && 'code' in e && e.code === 'EEXIST')) throw e;
        }
        await fs.inspectDirectory(path);
      }
      const path = fs.resolve(file.path);
      if (file.status === 'update') {
        const backup = path + '.' + randomUUID() + '.bak';
        await rename(path, backup);
        undo.push(() => rename(backup, path));
        if (digest((await fs.readText(backup, 1024 * 1024)).source) !== file.current)
          throw new Error('Stale file: ' + file.path);
        cleanup.push(backup);
      }
      const handle = await open(path, 'wx');
      undo.push(() => rm(path, { force: true }));
      try {
        await handle.writeFile(file.source);
      } finally {
        await handle.close();
      }
    }
  } catch (error) {
    const failures: unknown[] = [];
    for (const reverse of undo.reverse())
      await reverse().catch((cause: unknown) => failures.push(cause));
    if (failures.length)
      throw new AggregateError(
        [error, ...failures],
        'Incomplete module rollback. Inspect backup files.',
        { cause: error },
      );
    throw error;
  }
  for (const file of cleanup) await rm(file, { force: true });
}
