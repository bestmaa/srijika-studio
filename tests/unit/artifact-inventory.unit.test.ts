import {
  mkdtemp,
  realpath,
  rm,
  mkdir,
  readdir,
  writeFile,
  readFile,
  lstat,
  link,
  symlink,
  rename,
  unlink,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect, vi, onTestFinished } from 'vitest';
import { runSrijikaCli } from '../../packages/cli/src/cli.js';
import {
  artifactInventory,
  withArtifactBuild,
  withArtifactRead,
} from '../../packages/developer-engine/src/index.js';

const prefix = '.srijika/artifacts/';
const web = prefix + 'web/shop';
const cache = prefix + 'cache/first';
const all = { minAgeDays: 0 };
async function fixture() {
  const state = await realpath(await mkdtemp(join(tmpdir(), 'inventory-')));
  const root = join(state, 'project');
  await mkdir(root);
  vi.stubEnv('XDG_STATE_HOME', state);
  onTestFinished(async () => {
    vi.unstubAllEnvs();
    await rm(state, { force: true, recursive: true });
  });
  async function build(
    path: string,
    kind: 'web' | 'cargo' | 'test' | 'cache',
    files: Record<string, string | Buffer>,
  ) {
    await withArtifactBuild(root, path, kind, async () => {
      for (const [name, content] of Object.entries(files))
        await writeFile(join(root, path, name), content);
    });
  }
  async function snapshot() {
    const files = await readdir(state, { recursive: true, withFileTypes: true });
    return Promise.all(
      files.map(async (d) => {
        const path = join(d.parentPath, d.name);
        const stat = await lstat(path);
        return [
          path,
          stat.ino,
          stat.ctimeMs,
          stat.mtimeMs,
          d.isFile() ? await readFile(path, 'hex') : null,
        ];
      }),
    );
  }
  return { state, root, build, snapshot };
}

it('never adopts existing outputs, nested roots, unknown targets, assets, databases or source files', async () => {
  const { root, build, snapshot } = await fixture();
  for (const path of ['target', 'dist', 'assets', 'src', 'nested', web])
    await mkdir(join(root, path), { recursive: true });
  await writeFile(join(root, 'target', 'program'), 'independent');
  await writeFile(join(root, 'nested', 'srijika.workspace.json'), '{}');
  await writeFile(join(root, web, 'index.html'), 'manual');
  const original = await snapshot();
  expect(await artifactInventory(root, all)).toMatchObject({
    selected: [],
    bytes: 0,
    reclaimableBytes: 0,
  });
  expect(await snapshot()).toEqual(original);
  await expect(build(web, 'web', { 'index.html': 'replaced' })).rejects.toThrow();
  expect(await readFile(join(root, web, 'index.html'), 'utf8')).toBe('manual');
  for (const path of ['target', '../target', prefix + 'cargo/../../outside', prefix + 'cargo/a/b'])
    await expect(build(path, 'cargo', { program: 'x' })).rejects.toThrow();
  const invalid = [
    'data.db',
    'local.sqlite',
    'image.png',
    'src.ts',
    'Cargo.toml',
    'srijika.workspace.json',
  ];
  for (const [index, name] of invalid.entries()) {
    await expect(build(prefix + 'web/bad' + index, 'web', { [name]: 'private' })).rejects.toThrow();
  }
  const protectedPaths = (await artifactInventory(root, all)).protected.map((item) => item.path);
  expect(protectedPaths).toEqual(
    expect.arrayContaining([
      'assets',
      'dist',
      'nested',
      'src',
      'target',
      web,
      ...invalid.map((_, i) => prefix + 'web/bad' + i),
    ]),
  );
  expect((await artifactInventory(root, all)).owned).toEqual([]);
});

it('excludes active builds, active readers, failed producers and edited or replaced files', async () => {
  const { root, build } = await fixture();
  await withArtifactBuild(root, web, 'web', async () => {
    await writeFile(join(root, web, 'index.html'), 'first');
    expect(await artifactInventory(root, all)).toMatchObject({
      selected: [],
      protected: [{ path: web, reason: 'active lease' }],
    });
    await expect(withArtifactRead(root, web, () => Promise.resolve(true))).rejects.toThrow(/busy/);
  });
  const before = await artifactInventory(root, all);
  expect(before.selected).toEqual([web]);
  await expect(
    withArtifactRead(root, web, () => Promise.reject(new Error('Bad read'))),
  ).rejects.toThrow(/Bad read/);
  expect(await artifactInventory(root, all)).toEqual(before);
  await withArtifactRead(root, web, async () => {
    expect((await artifactInventory(root, all)).selected).toEqual([]);
    await expect(withArtifactRead(root, web, () => Promise.resolve(true))).rejects.toThrow(/busy/);
  });
  const newer = await artifactInventory(root, all);
  expect(newer.owned[0]!.lastUsed).toBeGreaterThan(before.owned[0]!.lastUsed);
  expect(newer.revision).not.toEqual(before.revision);
  const path = join(root, web, 'index.html');
  await rename(path, join(root, 'original'));
  await writeFile(path, 'first');
  expect((await artifactInventory(root, all)).selected).toEqual([]);
  const read = vi.fn(() => Promise.resolve(true));
  await expect(withArtifactRead(root, web, read)).rejects.toThrow();
  expect(read).not.toHaveBeenCalled();
  await build(cache, 'cache', { 'archive.bin': 'data', 'metadata.json': '{}' });
  expect(await withArtifactRead(root, cache, () => Promise.resolve(true))).toBe(true);
  await writeFile(join(root, cache, 'archive.bin'), 'edit');
  await expect(withArtifactRead(root, cache, read)).rejects.toThrow();
  expect(read).not.toHaveBeenCalled();
  expect((await artifactInventory(root, all)).selected).toEqual([]);
});

it('keeps linked entries, project boundaries and withheld paths out of the preview', async () => {
  const { root, build } = await fixture();
  await build(web, 'web', { 'index.html': 'one' });
  await build(cache, 'cache', { 'archive.bin': 'data', 'metadata.json': '{}' });
  await symlink(join(root, web), join(root, prefix + 'web/second'), 'junction');
  await writeFile(join(root, prefix + 'web/srijika.workspace.json'), '{}');
  await writeFile(
    join(root, 'srijika.disclosure.json'),
    JSON.stringify({ version: 1, excludePaths: [cache] }),
  );
  const result = await artifactInventory(root, all);
  expect(result.selected).toEqual([]);
  expect(JSON.stringify(result)).not.toContain(cache);
  expect(result.protected.map((row) => row.path)).toEqual(
    expect.arrayContaining(['[withheld]', web, prefix + 'web/second']),
  );
  await expect(build(prefix + 'web/hidden', 'web', { 'index.html': 'second' })).rejects.toThrow(
    /Nested/,
  );
});

it('selects the oldest eligible outputs to reach a budget and agrees with a read-only CLI', async () => {
  const { root, build, snapshot } = await fixture();
  const tests = prefix + 'test/run';
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
  onTestFinished(() => clock.mockRestore());
  await build(web, 'web', { 'index.html': 'site' });
  clock.mockReturnValue(1_800_001_000_000);
  await build(tests, 'test', { 'junit.xml': 'tests' });
  expect((await artifactInventory(root)).selected).toEqual([]);
  await expect(artifactInventory(root, { maxBytes: -1 })).rejects.toThrow(/nonnegative/);
  const before = await snapshot();
  const result = await artifactInventory(root, { maxBytes: 5, ...all });
  expect(result).toMatchObject({
    overBudgetBytes: 4,
    plannedBytes: 4,
    remainingBytes: 5,
    selected: [web],
  });
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  onTestFinished(() => log.mockRestore());
  const args = [
    'artifacts',
    'preview',
    '--project',
    root,
    '--max-bytes',
    '5',
    '--min-age-days',
    '0',
    '--json',
  ];
  expect(await runSrijikaCli(args)).toBe(0);
  expect(JSON.parse(String(log.mock.lastCall?.[0]))).toEqual(result);
  await expect(runSrijikaCli([...args, '--apply'])).rejects.toThrow();
  expect(await snapshot()).toEqual(before);
});

it('matches independent file allocation without double counting links or conflating duplicate copies', async () => {
  const { root, build } = await fixture();
  const paths: string[] = [];
  const block = Buffer.alloc(1024 * 1024, 37);
  for (let i = 0; i < 8; i++) {
    const directory = prefix + 'cargo/output' + i;
    await build(directory, 'cargo', { program: block });
    paths.push(join(root, directory, 'program'));
  }
  const shared = prefix + 'test/shared';
  await build(shared, 'test', { 'results.json': 'shared' });
  const sharedFile = join(root, shared, 'results.json');
  const alias = join(root, 'independent.json');
  await link(sharedFile, alias);
  const allocated = async () => {
    const files = new Map<string, number>();
    for (const path of [...paths, sharedFile, alias]) {
      const stat = await lstat(path).catch(() => undefined);
      if (stat) files.set(stat.dev + '/' + stat.ino, stat.blocks * 512);
    }
    return [...files.values()].reduce((sum, n) => sum + n, 0);
  };
  const initial = await allocated();
  const times = [];
  const start = performance.now();
  const report = await artifactInventory(root, all);
  times.push(performance.now() - start);
  expect(report.owned).toHaveLength(8);
  expect(report.plannedBytes).toBe(block.length * 8);
  expect(report.duplicates).toHaveLength(7);
  expect(report.selected).not.toContain(shared);
  if (process.env['SRIJIKA_INVENTORY_BENCHMARK']) {
    for (let n = 0; n < 4; n++) {
      const start = performance.now();
      const next = await artifactInventory(root, all);
      times.push(performance.now() - start);
      expect(next).toEqual(report);
    }
  }
  const peakKiB = process.resourceUsage().maxRSS;
  for (const path of paths) await unlink(path);
  const delta = initial - (await allocated());
  if (process.env['SRIJIKA_INVENTORY_BENCHMARK'])
    console.info({
      medianMs: times.sort((a, b) => a - b)[2],
      peakKiB,
      reported: report.reclaimableBytes,
      delta,
    });
  if (process.platform !== 'win32') expect(report.reclaimableBytes).toBe(delta);
  else expect(report.reclaimableBytes).toBeNull();
  expect(await readFile(alias, 'utf8')).toBe('shared');
  expect(await readFile(sharedFile, 'utf8')).toBe('shared');
}, 30000);
