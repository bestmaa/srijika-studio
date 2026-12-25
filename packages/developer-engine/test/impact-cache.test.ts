import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
  utimes,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { SrijikaProjectFileSystem } from '../src/project-filesystem.js';
import { digest } from '../src/backend/impact.js';
import { reserveSummaries } from '../src/backend/impact-lease.js';
import { loadProjectImpact } from '../src/backend/context.js';
import type { ImpactCacheStats } from '../src/backend/impact-cache.js';
import { loadBackendImpact } from '../src/backend/workspace-impact.js';

async function fixture() {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'graph-reuse-')));
  vi.stubEnv('XDG_CACHE_HOME', parent);
  onTestFinished(async () => {
    vi.unstubAllEnvs();
    await rm(parent, { recursive: true, force: true });
  });
  const dir = join(parent, '.srijika-graph-cache');
  const root = join(parent, 'project');
  await mkdir(join(root, 'src', 'features'), { recursive: true });
  const file = (name: string) => join(root, 'src', name);
  const write = (name: string, body: string) => writeFile(file(name), body);
  await write('money.ts', 'export const amount = row => row.price_minor;');
  await write('prices.ts', "import './money';import 'https://token:private@site.invalid';");
  const stats: ImpactCacheStats[] = [];
  async function scan(cache: ImpactCacheStats['mode'], target?: 'go' | 'typescript') {
    const options = { cache, onStats: (s: ImpactCacheStats) => stats.push(s) };
    const { graph } = target
      ? await loadBackendImpact(root, undefined, target, options)
      : await loadProjectImpact(root, undefined, options);
    return { graph, info: stats.at(-1)! };
  }
  return { parent, root, dir, file, write, scan };
}

it.each(['memory', 'disk'] as const)(
  'checks every content revision before reusing %s summaries',
  async (mode) => {
    const { root, file, write, scan } = await fixture();
    async function verify(reused: number) {
      const { graph, info } = await scan(mode);
      expect(info.reused).toBe(reused);
      expect(info.elapsedMs).toBeGreaterThanOrEqual(0);
      expect(graph).toEqual((await scan('off')).graph);
      return graph;
    }
    const first = await verify(0);
    const second = await verify(2);
    expect(second).toEqual(first);
    second.edges[0]!.location.line = 99;
    expect(await verify(2)).toEqual(first);
    await write('money.ts', 'export const amount = row => row.total_minor;');
    expect((await verify(1)).revision).not.toBe(first.revision);
    await rename(file('money.ts'), file('value.ts'));
    expect((await verify(1)).nodes.some((n) => n.kind === 'uncertain')).toBe(true);
    await rm(file('value.ts'));
    await verify(1);
    await write('money.ts', 'export const amount = 10;');
    await verify(1);
    await writeFile(join(root, 'tsconfig.json'), '{"compilerOptions":{"baseUrl":"."}}');
    await verify(0);
    await write('request.ts', "fetch('/api/menu?token=confidential')");
    await verify(2);
    await verify(2);
    await writeFile(join(root, 'go.mod'), 'module restaurant.test/app\n');
    await write('main.go', 'package main\nfunc main() {}');
    await mkdir(file('shared/access'), { recursive: true });
    await write('shared/access/access.go', 'package access\nfunc Identify() {}');
    const bindings = join(root, 'srijika.bindings.json');
    const authenticate = { file: 'src/shared/access/access.go', symbol: 'Identify' };
    await writeFile(
      bindings,
      JSON.stringify({ version: 1, targets: { go: { providers: { authenticate } } } }),
    );
    const switched = await scan(mode, 'go');
    expect(switched.info.reused).toBe(0);
    expect(switched.graph).toEqual((await scan('off', 'go')).graph);
    expect((await scan(mode, 'go')).info.reused).toBe(2);
    await rm(bindings);
    await verify(0);
    expect((await scan('clear')).info).toMatchObject({ persistence: 'cleared', reused: 0 });
    await verify(0);
  },
);

it('keeps data local, isolates projects and replaces incomplete or corrupt entries', async () => {
  const { root, dir, parent, scan } = await fixture();
  expect((await scan('memory')).info.parsed).toBe(2);
  expect(await readdir(parent)).toEqual(['project']);
  const { graph, info } = await scan('disk');
  expect(info).toMatchObject({ persistence: 'saved', reused: 0 });
  const filename = join(dir, (await readdir(dir))[0]!);
  const raw = await readFile(filename, 'utf8');
  expect(raw).not.toMatch(/token|private|amount|price_minor|money|prices|project|invalid/);
  expect((await scan('disk')).info).toMatchObject({ persistence: 'unchanged', reused: 2 });
  for (const bad of [raw.slice(0, 50), raw.replace(/"[0-9a-f]{64}"/, '""'), '{}']) {
    await writeFile(filename, bad);
    const fresh = await scan('disk');
    expect(fresh.info).toMatchObject({ persistence: 'saved', reused: 0 });
    expect(fresh.graph).toEqual(graph);
  }
  const other = join(parent, 'other');
  await rename(root, other);
  let hits;
  await loadProjectImpact(other, undefined, {
    cache: 'disk',
    onStats: (info) => {
      hits = info.reused;
    },
  });
  expect(hits).toBe(0);
  expect(await readdir(dir)).toHaveLength(2);
  await loadProjectImpact(other, undefined, { cache: 'clear' });
  expect(await readFile(filename, 'utf8')).toBe(raw);
});

it.skipIf(process.platform === 'win32')(
  'never traverses linked cache directories, files or project sources',
  async () => {
    const { dir, parent, file, scan } = await fixture();
    const outside = join(parent, 'outside');
    await mkdir(outside, { mode: 0o700 });
    await symlink(outside, dir);
    expect((await scan('disk')).info.persistence).toBe('unavailable');
    await expect(scan('clear')).rejects.toThrow('safely clear');
    expect(await readdir(outside)).toEqual([]);
    await rm(dir);
    await scan('disk');
    const cache = join(dir, (await readdir(dir))[0]!);
    const target = join(outside, 'protected');
    await writeFile(target, 'leave alone');
    await rm(cache);
    await symlink(target, cache);
    expect((await scan('disk')).info.persistence).toBe('unavailable');
    await expect(scan('clear')).rejects.toThrow('safely clear');
    expect(await readFile(target, 'utf8')).toBe('leave alone');
    await rm(file('money.ts'));
    await symlink(target, file('money.ts'));
    await expect(scan('disk')).rejects.toThrow(/symbolic link/);
  },
);
it('coordinates cold readers, rechecks disclosure and recovers an abandoned lock', async () => {
  const { dir, root, scan } = await fixture();
  const key = digest(root);
  const held = await reserveSummaries(key);
  expect(held).toBeDefined();
  expect(await reserveSummaries(key, 30)).toBeUndefined();
  const directory = vi.spyOn(SrijikaProjectFileSystem.prototype, 'inspectDirectory');
  const active = scan('disk');
  try {
    await vi.waitFor(() => expect(directory).toHaveBeenCalledWith(key + '.lock'));
  } finally {
    directory.mockRestore();
    await held!.release();
  }
  const { info } = await active;
  expect(info.sharing).toMatchObject({ state: 'waited' });
  expect(info.parsed).toBe(2);
  expect((await scan('disk')).info.reused).toBe(2);
  await writeFile(
    join(root, 'srijika.disclosure.json'),
    JSON.stringify({ version: 1, excludeText: ['restricted'] }),
  );
  expect((await scan('disk')).info.reused).toBe(0);
  const lock = join(dir, key + '.lock');
  await mkdir(lock);
  const old = new Date(Date.now() - 120000);
  await utimes(lock, old, old);
  expect((await scan('disk')).info.sharing?.state).toBe('recovered');
  expect((await scan('off')).info.sharing).toBeUndefined();
  expect(await readdir(dir)).toEqual([key + '.json']);
});

it('falls back without publishing over a busy cache', async () => {
  const { root, scan, dir } = await fixture();
  const lock = await reserveSummaries(digest(root));
  try {
    const { info, graph } = await scan('disk');
    expect(info.sharing?.state).toBe('busy');
    expect(info.persistence).toBe('unavailable');
    expect(graph).toEqual((await scan('off')).graph);
    expect(await readdir(dir)).toEqual([digest(root) + '.lock']);
  } finally {
    await lock?.release();
  }
}, 15000);
it('keeps a fresh writer when contenders recover the same abandoned lock', async () => {
  const { dir, root } = await fixture();
  const key = digest(root);
  const lock = join(dir, key + '.lock');
  const old = new Date(Date.now() - 120000);
  const first = await reserveSummaries(key);
  await utimes(lock, old, old);
  expect(await reserveSummaries(key, 40)).toBeUndefined();
  expect(await first!.held()).toBe(true);
  await first!.release();
  const dead = spawnSync(process.execPath, ['-e', '']);
  expect(dead.status).toBe(0);
  await mkdir(join(lock, dead.pid + '-' + randomUUID()), { recursive: true });
  await utimes(lock, old, old);
  const results = await Promise.all([reserveSummaries(key, 300), reserveSummaries(key, 300)]);
  const live = results.filter((item) => item !== undefined);
  expect(live).toHaveLength(1);
  await first!.release();
  expect(await live[0]!.held()).toBe(true);
  await live[0]!.release();
  expect(await readdir(dir)).toEqual([]);
});
