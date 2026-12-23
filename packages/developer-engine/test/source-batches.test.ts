import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { SrijikaProjectFileSystem } from '../src/project-filesystem.js';
import { readGoWorkspace } from '../src/backend/go-workspace.js';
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

it('keeps Go sources ordered across batches and charges manifests against the byte limit', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'go-source-batch-')));
  try {
    const fs = await SrijikaProjectFileSystem.open(root);
    await writeFile(join(root, 'go.mod'), 'module example.org/app\n');
    const paths = Array.from({ length: 25 }, (_, i) => 'source' + i + '.go');
    for (const path of paths) await writeFile(join(root, path), 'package app\n');
    const original = fs.readText.bind(fs);
    let active = 0,
      peak = 0;
    fs.readText = async (path, max) => {
      peak = Math.max(peak, ++active);
      try {
        return await original(path, max);
      } finally {
        active--;
      }
    };
    expect((await readGoWorkspace(fs)).sources.map((s) => s.path)).toEqual(paths.sort());
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(12);
    const bytes = Buffer.alloc(256 * 1024, 32);
    for (let i = 0; i < 64; i++) await writeFile(join(root, 'source' + i + '.go'), bytes);
    await expect(readGoWorkspace(fs)).rejects.toThrow('16 MiB');
    expect(active).toBe(0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
