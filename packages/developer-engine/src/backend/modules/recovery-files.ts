import { link, mkdir, open, rename, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { SrijikaProjectFileSystem } from '../../project-filesystem.js';
import { digest, readCurrent } from './files.js';

export function recoveryPath(path: string) {
  return (
    path.length <= 512 &&
    path.split('/').every((piece) => /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/u.test(piece)) &&
    /(?:^|\/)(?:src\/[^/].*\.(?:[cm]?[jt]sx?|go|rs|py|css|md|svg|png|webp)|srijika\.modules\.json|srijika\.server\.ts|srijika\.portable\/[a-f0-9]{64}\.json|app\/modules\/[^/]+\/page\.tsx)$/u.test(
      path,
    ) &&
    !/(?:^|\/)(?:node_modules|migrations|dist|build)(?:\/|$)/iu.test(path)
  );
}

export async function recoveryDir(fs: SrijikaProjectFileSystem, path: string, mode = 0o700) {
  const pieces = path.split('/');
  for (let i = 0; i < pieces.length; i++) {
    const part = pieces.slice(0, i + 1).join('/');
    await mkdir(fs.resolve(part), { mode }).catch((error: unknown) => {
      if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
    });
    await fs.inspectDirectory(part);
  }
}

export const recoveryArtifact = (path: string, id: string, kind: 'bak' | 'new') =>
  path + '.srijika-' + id + '.' + kind;

async function stage(fs: SrijikaProjectFileSystem, path: string, source: string, mode: number) {
  const handle = await open(fs.resolve(path), 'wx', mode);
  try {
    await handle.writeFile(source);
    await handle.sync();
  } catch (error) {
    await rm(fs.resolve(path), { force: true });
    throw error;
  } finally {
    await handle.close();
  }
}

export async function createRecoveryFile(
  fs: SrijikaProjectFileSystem,
  path: string,
  source: string,
  id: string,
) {
  const temporary = recoveryArtifact(path, id, 'new');
  await stage(fs, temporary, source, 0o600);
  try {
    await link(fs.resolve(temporary), fs.resolve(path));
  } finally {
    await rm(fs.resolve(temporary), { force: true });
  }
}

export async function recoveryHash(fs: SrijikaProjectFileSystem, path: string) {
  const source = await readCurrent(fs, path);
  return source === undefined ? null : digest(source);
}

export async function replaceRecoveryFile(
  fs: SrijikaProjectFileSystem,
  path: string,
  current: string | null,
  source: string | null,
  mode: number,
  id: string,
  resume = false,
) {
  const target = fs.resolve(path);
  const backup = recoveryArtifact(path, id, 'bak');
  const temporary = recoveryArtifact(path, id, 'new');
  if (current !== (await recoveryHash(fs, path)))
    throw new Error('File changed during recovery: ' + path);
  const folder = dirname(path).replaceAll('\\', '/');
  if (folder !== '.') await recoveryDir(fs, folder, 0o755);
  const existingBackup = await recoveryHash(fs, backup);
  const existingTemporary = await recoveryHash(fs, temporary);
  if (!resume && (existingBackup || existingTemporary))
    throw new Error('A prior recovery artifact still exists: ' + path);
  if (current !== null && existingBackup) {
    if (existingBackup !== current) throw new Error('Review the existing backup for ' + path);
    await rm(fs.resolve(backup));
  }
  if (existingTemporary && (source === null || digest(source) !== existingTemporary)) {
    if ((await fs.inspectRegularFile(temporary)).nlink !== 1)
      throw new Error('Review the linked staged file for ' + path);
    await rm(fs.resolve(temporary));
  }
  if (source !== null && (await recoveryHash(fs, temporary)) === null)
    await stage(fs, temporary, source, mode);
  if (current !== null) {
    await rename(target, fs.resolve(backup));
    if ((await recoveryHash(fs, backup)) !== current) {
      await link(fs.resolve(backup), target);
      await rm(fs.resolve(backup));
      throw new Error('File changed during recovery: ' + path);
    }
  }
  if (source !== null) {
    await link(fs.resolve(temporary), target);
    await rm(fs.resolve(temporary));
  }
  if (current !== null) await rm(fs.resolve(backup));
}
