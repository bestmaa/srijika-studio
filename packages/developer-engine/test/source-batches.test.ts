import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { SrijikaProjectFileSystem } from '../src/project-filesystem.js';
import { readBatches } from '../src/source-batches.js';

it('bounds concurrent reads and returns the first input error in source order', async () => {
  const paths = Array.from({ length: 37 }, (_, i) => String(i));
  const seen: string[] = [];
  let current = 0,
    peak = 0;
  const scan = async (fail = false) => {
    for await (const result of readBatches(paths, async (path) => {
      current++;
      peak = Math.max(peak, current);
      await new Promise((resolve) => setTimeout(resolve, path === '2' ? 8 : 1));
      current--;
      if (fail && (path === '2' || path === '4')) throw new Error('Bad path ' + path);
      return path;
    }))
      seen.push(result);
  };
  await scan();
  expect(peak).toBeGreaterThan(1);
  expect(peak).toBeLessThanOrEqual(12);
  expect(seen).toEqual(paths);
  await expect(scan(true)).rejects.toThrow('Bad path 2');
  expect(current).toBe(0);
});

it('retains byte limits, valid UTF-8 and link rejection across batch paths', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'source-batch-')));
  try {
    const fs = await SrijikaProjectFileSystem.open(root);
    const options = { maximumFiles: 16, batchValidation: true };
    const scan = async () => {
      const data: string[] = [];
      for await (const { file } of fs.walkText(['src'], options, 3)) data.push(file.source);
      return data;
    };
    await mkdir(join(root, 'src'));
    const file = join(root, 'src', 'text.ts');
    await writeFile(file, 'क');
    expect(await scan()).toEqual(['क']);
    await writeFile(file, 'कa');
    await expect(scan()).rejects.toThrow('byte');
    await writeFile(file, Buffer.from([0xff]));
    await expect(scan()).rejects.toThrow('UTF-8');
    await symlink(root, join(root, 'src', 'link'), 'junction');
    await expect(fs.walkFiles(['src'], options)).rejects.toThrow('symbolic link');
    await expect(scan()).rejects.toThrow('symbolic link');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
