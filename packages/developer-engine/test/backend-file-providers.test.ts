import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  copyFile,
  link,
  mkdtemp,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { memory } from '../../../examples/file-provider/memory.ts';
import type { Contract, Storage } from '../../../examples/file-provider/memory-data.ts';
import { initializeBackend } from '../src/backend/database.js';
import { applyModules, planModules } from '../src/backend/modules/index.js';
import { moduleResult } from '../src/backend/module-result.js';

const require = createRequire(import.meta.url);
const key = '12345678-abcd-0000-0000-0123456789ab';
const options = { limit: 524288 };
let root: string;
let directory: string;
let provider: Contract;
let disk: Storage;
beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'sj-files-')));
  await initializeBackend(root, 'sqlite');
  const plain = await planModules(root, 'auth');
  expect(plain.files.some((f) => f.path.includes('/file-upload/'))).toBe(false);
  const plan = await planModules(root, 'file-upload');
  await applyModules(root, 'file-upload', plan.planId);
  const base = join(root, 'src/shared/modules/file-upload');
  for (const file of ['memory.ts', 'memory-data.ts'])
    await copyFile(resolve('../../examples/file-provider', file), join(base, file));
  provider = (await import(pathToFileURL(join(base, 'provider.ts')).href)) as Contract;
  const { local } = (await import(pathToFileURL(join(base, 'local.ts')).href)) as {
    local: (dir: string) => Storage;
  };
  directory = join(root, 'private');
  disk = local(directory);
}, 20000);
afterAll(async () => {
  if (root) await rm(root, { recursive: true, force: true });
});

it('type checks the generated module and the external replacement together', async () => {
  await writeFile(
    join(root, 'check.ts'),
    [
      "import * as files from './src/shared/modules/file-upload/provider.ts';",
      "import {memory} from './src/shared/modules/file-upload/memory.ts';",
      "import {useProvider} from './src/shared/modules/file-upload/store.ts';",
      'useProvider(memory(files));',
    ].join('\n'),
  );
  await writeFile(
    join(root, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        exactOptionalPropertyTypes: true,
        noUncheckedIndexedAccess: true,
        module: 'ESNext',
        moduleResolution: 'bundler',
        target: 'ES2022',
        noEmit: true,
        allowImportingTsExtensions: true,
        skipLibCheck: true,
        types: ['node'],
        typeRoots: [resolve('node_modules/@types')],
      },
      include: ['check.ts', 'src/shared/modules/**/*.ts'],
    }),
  );
  execFileSync(process.execPath, [require.resolve('typescript/bin/tsc'), '-p', root], {
    stdio: 'inherit',
  });
}, 30000);

async function* bytes(...sizes: number[]) {
  for (const size of sizes) yield await Promise.resolve(Buffer.alloc(size, 7));
}
async function sizes(chunks: AsyncIterable<Uint8Array>) {
  const all: number[] = [];
  for await (const chunk of chunks) {
    expect(chunk.every((n) => n === 7)).toBe(true);
    all.push(chunk.length);
  }
  return all;
}

describe.each(['disk', 'substitute'])('%s provider', (name) => {
  const store = () => (name === 'disk' ? disk : memory(provider));
  it('limits and streams both ways without clobbering an existing key', async () => {
    const p = store();
    for (const source of [bytes(), bytes(0), bytes(524288, 1)]) {
      await expect(p.write(key, source, options)).rejects.toMatchObject({ status: 413 });
      await expect(p.stat(key, options)).rejects.toMatchObject({ status: 404 });
    }
    await p.write(key, bytes(524288), options);
    await expect(p.write(key, bytes(1), options)).rejects.toMatchObject({ status: 409 });
    expect(await p.stat(key, options)).toEqual({ size: 524288 });
    await expect(sizes(p.read(key, { limit: 4096 }))).rejects.toMatchObject({ status: 413 });
    expect(await sizes(p.read(key, options))).toEqual(Array<number>(8).fill(65536));
    await p.delete(key, options);
    await p.delete(key, options);
    await expect(sizes(p.read(key, options))).rejects.toMatchObject({ status: 404 });
  });
  it('rejects invalid object names before touching storage', async () => {
    const p = store();
    for (const bad of ['../' + key, key.toUpperCase(), '-'.repeat(36), '', key + '\n']) {
      await expect(p.write(bad, bytes(2), options)).rejects.toMatchObject({ status: 400 });
      await expect(p.stat(bad, options)).rejects.toMatchObject({ status: 400 });
      await expect(sizes(p.read(bad, options))).rejects.toMatchObject({ status: 400 });
      await expect(p.delete(bad, options)).rejects.toMatchObject({ status: 400 });
    }
  });
  it('cancels between chunks and releases incomplete writes', async () => {
    const p = store();
    const controller = new AbortController();
    const cancelled = { ...options, signal: controller.signal };
    async function* interrupted() {
      yield Buffer.alloc(65536);
      await expect(p.stat(key, options)).rejects.toMatchObject({ status: 404 });
      controller.abort();
      yield Buffer.alloc(1);
    }
    await expect(p.write(key, interrupted(), cancelled)).rejects.toMatchObject({ status: 499 });
    await expect(p.stat(key, options)).rejects.toMatchObject({ status: 404 });
    if (name === 'disk') expect(await readdir(directory)).toEqual([]);
    await p.write(key, bytes(65537), options);
    await expect(p.delete(key, cancelled)).rejects.toMatchObject({ status: 499 });
    const stop = new AbortController();
    const stream = p.read(key, { ...options, signal: stop.signal })[Symbol.asyncIterator]();
    await stream.next();
    stop.abort();
    await expect(stream.next()).rejects.toMatchObject({ status: 499 });
    await p.delete(key, options);
  });
});

it('removes staged files after a failed stream and redacts the failure', async () => {
  async function* broken() {
    yield await Promise.resolve(Buffer.alloc(65536));
    throw new Error('private file path');
  }
  for (const p of [disk, memory(provider)])
    await expect(p.write(key, broken(), options)).rejects.toMatchObject({
      status: 503,
      message: 'File operation failed.',
    });
  expect(await readdir(directory)).toEqual([]);
});

it.skipIf(process.platform === 'win32')('refuses symlinks as stored objects', async () => {
  const link = randomUUID();
  await symlink(join(root, 'check.ts'), join(directory, link));
  await expect(sizes(disk.read(link, options))).rejects.toMatchObject({ status: 503 });
  await expect(disk.stat(link, options)).rejects.toMatchObject({ status: 503 });
  await disk.delete(link, options);
});

it.each(['COMMIT', 'ROLLBACK'])('preserves both objects if %s is unconfirmed', async (sql) => {
  const removeOld = vi.fn(() => Promise.resolve());
  const removeNew = vi.fn(() => Promise.resolve());
  const run = () => Promise.resolve(new Response(null, { status: sql === 'COMMIT' ? 201 : 403 }));
  const query = vi.fn((statement: string) =>
    statement === sql ? Promise.reject(new Error('connection lost')) : Promise.resolve(),
  );
  await expect(moduleResult(query, run, [removeOld], [removeNew])).rejects.toThrow(
    'connection lost',
  );
  expect(removeOld).not.toHaveBeenCalled();
  expect(removeNew).not.toHaveBeenCalled();
});

it('refuses a second directory entry for a private object', async () => {
  const name = randomUUID();
  await link(join(root, 'check.ts'), join(directory, name));
  await expect(sizes(disk.read(name, options))).rejects.toMatchObject({ status: 503 });
  await disk.delete(name, options);
});

it.each([true, false])('cleans failed work only on confirmed rollback (%s)', async (confirmed) => {
  const calls: string[] = [];
  const query = (sql: string) => {
    calls.push(sql);
    return confirmed ? Promise.resolve() : Promise.reject(new Error('lost'));
  };
  const cleanup = () => {
    calls.push('cleanup');
    return Promise.resolve();
  };
  await expect(
    moduleResult(query, () => Promise.reject(new Error('operation failed')), [], [cleanup]),
  ).rejects.toThrow(confirmed ? 'operation failed' : 'lost');
  expect(calls).toEqual(confirmed ? ['ROLLBACK', 'cleanup'] : ['ROLLBACK']);
});
