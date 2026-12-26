import { createHash, randomUUID } from 'node:crypto';
import { link, mkdir, open, rename, rm, rmdir } from 'node:fs/promises';
import type { SrijikaProjectFileSystem } from '../../project-filesystem.js';

export const digest = (value: string | Uint8Array) =>
  createHash('sha256').update(value).digest('hex');
export type PlannedFile = {
  path: string;
  status: 'unchanged' | 'conflict' | 'create' | 'update';
  source: string;
  current: string | null;
  edited: boolean;
};

export async function readCurrent(fs: SrijikaProjectFileSystem, path: string) {
  if (!(await fs.isRegularFile(path))) return undefined;
  const { data } = await fs.readBytes(path, 1024 * 1024);
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data);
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

export type ModuleChange = PlannedFile | { path: string; status: 'remove'; current: string };

export async function writePlan(fs: SrijikaProjectFileSystem, files: ModuleChange[]) {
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
      if (file.status === 'update' || file.status === 'remove') {
        const backup = path + '.' + randomUUID() + '.bak';
        await rename(path, backup);
        undo.push(async () => {
          // A concurrent writer may have recreated the original. Never replace that file.
          await link(backup, path);
          await rm(backup);
        });
        if (digest((await fs.readBytes(backup, 1024 * 1024)).data) !== file.current)
          throw new Error('Stale file: ' + file.path);
        cleanup.push(backup);
        if (file.status === 'remove') continue;
      }
      const handle = await open(path, 'wx');
      const created = await handle.stat();
      let complete = false;
      undo.push(async () => {
        const current = await fs.inspectRegularFile(file.path);
        if (
          current.ino !== created.ino ||
          current.dev !== created.dev ||
          (complete &&
            !(
              await fs.readBytes(file.path, Math.max(1, Buffer.byteLength(file.source)))
            ).data.equals(Buffer.from(file.source)))
        )
          throw new Error('Concurrent change in ' + file.path);
        await rm(path);
      });
      try {
        await handle.writeFile(file.source);
        complete = true;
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
