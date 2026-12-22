import type { Stats } from 'node:fs';
import { mkdir, open, rename, rm, rmdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { hash, manifestName, validateGeneratorId, validatePaths } from './generation-model.js';
import { snapshot } from './generation-plan.js';

type Files = ReadonlyMap<string, string>;

function hasCode(error: unknown, code: string) {
  return error instanceof Error && 'code' in error && error.code === code;
}

function same(left: Stats | undefined, right: Stats | undefined) {
  return left?.dev === right?.dev && left?.ino === right?.ino;
}

async function directory(fs: SrijikaProjectFileSystem, path: string) {
  try {
    return await fs.inspectDirectory(path);
  } catch (error) {
    if (!hasCode(error, 'ENOENT')) throw error;
    return undefined;
  }
}

async function ensure(
  fs: SrijikaProjectFileSystem,
  base: string,
  parts: string[],
  created?: Set<string>,
) {
  let path = base;
  await fs.inspectDirectory(path);
  for (const part of parts) {
    path = join(path, part);
    try {
      await mkdir(path, { mode: 0o700 });
      created?.add(path);
    } catch (error) {
      if (!hasCode(error, 'EEXIST') || (created && !created.has(path))) throw error;
    }
    await fs.inspectDirectory(path);
  }
  return path;
}

async function locked(
  fs: SrijikaProjectFileSystem,
  path: string,
  task: (assertLock: () => Promise<void>) => Promise<void>,
) {
  const handle = await open(path, 'wx', 0o600).catch((error: unknown) => {
    if (hasCode(error, 'EEXIST'))
      throw new Error('Generation locked. Check ' + path, { cause: error });
    throw error;
  });
  try {
    const owner = await handle.stat();
    try {
      await handle.writeFile(String(process.pid) + '\n');
      await task(async () => {
        if (!same(owner, await fs.inspectRegularFile(path)))
          throw new Error('Generation lock was replaced. Check ' + path);
      });
    } finally {
      if (same(owner, await fs.inspectRegularFile(path))) await unlink(path);
    }
  } finally {
    await handle.close();
  }
}

function matches(current: Files, expected: Files) {
  if (current.size !== expected.size) return false;
  for (const [path, digest] of expected) if (current.get(path) !== digest) return false;
  return true;
}

async function checkTree(
  fs: SrijikaProjectFileSystem,
  path: string,
  id: string,
  identity: Stats,
  expected?: Files,
) {
  const { current, recorded } = await snapshot(fs, path, id);
  if (
    !same(identity, await fs.inspectDirectory(path)) ||
    !matches(current, recorded) ||
    (expected && !matches(current, expected))
  ) {
    throw new Error('Generation conflict. Output changed during apply: ' + path);
  }
  return current;
}

async function stageFiles(fs: SrijikaProjectFileSystem, path: string, files: Files, staged: Stats) {
  const directories = new Set([path]);
  const written = new Map<string, string>();
  try {
    for (const [name, content] of files) {
      const parts = name.split('/');
      const file = parts.pop()!;
      const folder = await ensure(fs, path, parts, directories);
      const destination = join(folder, file);
      await writeFile(destination, content, { flag: 'wx', mode: 0o600, flush: true });
      written.set(destination, content);
    }
  } catch (error) {
    // A partial tree has no reliable manifest. Remove only our completed writes and empty directories.
    if (same(staged, await directory(fs, path))) {
      for (const [name, text] of written) {
        const bytes = Buffer.byteLength(text);
        const { source, size } = await fs.readText(name, Math.max(bytes, 1));
        if (size === bytes && source === text) await unlink(name);
      }
      for (const folder of [...directories].reverse()) {
        await fs.inspectDirectory(folder);
        await rmdir(folder).catch((e: unknown) => {
          if (!hasCode(e, 'ENOTEMPTY') && !hasCode(e, 'EEXIST')) throw e;
        });
      }
    }
    throw error;
  }
}

// A failed rename can have taken effect. Restore by identity, never over a new tree.
async function restore(
  fs: SrijikaProjectFileSystem,
  output: string,
  pending: string,
  previous: string,
  staged: Stats,
  old: Stats | undefined,
) {
  if (same(staged, await directory(fs, output)) && !(await directory(fs, pending)))
    await rename(output, pending);
  if (old && same(old, await directory(fs, previous))) {
    if (await directory(fs, output)) throw new Error('Output directory occupied.');
    await rename(previous, output);
  }
}

async function replace(
  fs: SrijikaProjectFileSystem,
  base: string,
  id: string,
  files: Files,
  verify: () => Promise<void>,
) {
  const output = join(base, id);
  const pending = join(base, '.' + id + '.pending');
  const previous = join(base, '.' + id + '.previous');
  if ((await directory(fs, previous)) || (await directory(fs, pending)))
    throw new Error('Interrupted generation. Recover ' + previous + ' and ' + pending + ' first.');

  const old = await directory(fs, output);
  const original = old && (await checkTree(fs, output, id, old));
  const expected = new Map([...files].map(([name, content]) => [name, hash(content)]));
  await mkdir(pending, { mode: 0o700 });
  const staged = await fs.inspectDirectory(pending);
  await stageFiles(fs, pending, files, staged);
  try {
    await checkTree(fs, pending, id, staged, expected);
    await verify();
    if (!same(old, await directory(fs, output)) || (await directory(fs, previous)))
      throw new Error('Generation conflict. Output changed during apply.');
    try {
      if (old) await rename(output, previous);
      if ((await directory(fs, output)) || !same(staged, await fs.inspectDirectory(pending)))
        throw new Error('Generation conflict. Output changed during replacement.');
      await rename(pending, output);
      await checkTree(fs, output, id, staged, expected);
      if (old) await checkTree(fs, previous, id, old, original);
    } catch (error) {
      try {
        await restore(fs, output, pending, previous, staged, old);
      } catch (recovery) {
        throw new AggregateError(
          [error, recovery],
          'Generation rollback interrupted. Inspect ' + previous,
          { cause: recovery },
        );
      }
      throw error;
    }
    // Only dispose of the old tree after both trees have been verified.
    if (old) await rm(previous, { recursive: true });
  } finally {
    if (same(staged, await directory(fs, pending))) {
      await checkTree(fs, pending, id, staged, expected);
      await rm(pending, { recursive: true });
    }
  }
}

export async function writeGeneration(
  root: string,
  id: string,
  files: ReadonlyMap<string, string>,
  verify: () => Promise<void>,
): Promise<void> {
  return writeOwnedTree(root, id, files, verify, ['.srijika', 'generated', 'backend']);
}

export async function writeSummary(root: string, files: Files, verify: () => Promise<void>) {
  return writeOwnedTree(root, 'summary', files, verify, ['.srijika']);
}

async function writeOwnedTree(
  root: string,
  id: string,
  files: Files,
  verify: () => Promise<void>,
  segments: string[],
) {
  validateGeneratorId(id);
  const stable = new Map(files);
  if (!stable.has(manifestName)) throw new Error('Missing generation manifest.');
  validatePaths([...stable.keys()].filter((path) => path !== manifestName));
  const fs = await SrijikaProjectFileSystem.open(root);
  const base = await ensure(fs, fs.root, segments);
  await locked(fs, join(base, '.' + id + '.lock'), (assertLock) =>
    replace(fs, base, id, stable, async () => {
      await verify();
      await assertLock();
    }),
  );
}
