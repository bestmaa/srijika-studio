import { execFile } from 'node:child_process';
import {
  copyFile,
  link,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  statfs,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import ts from 'typescript';
import { it, expect, vi, onTestFinished } from 'vitest';
import { runSrijikaCli } from '../../packages/cli/src/cli.js';
import {
  artifactInventory,
  artifactStatus,
  stageArtifacts,
  finishArtifacts,
  storagePreflight,
  withArtifactBuild,
  withArtifactRead,
} from '../../packages/developer-engine/src/index.js';

const web = '.srijika/artifacts/web/site';
const test = '.srijika/artifacts/test/results';
const cargo = '.srijika/artifacts/cargo/demo';
const all = { minAgeDays: 0 };
async function setup() {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'storage-')));
  const root = join(base, 'project');
  vi.stubEnv('XDG_STATE_HOME', base);
  onTestFinished(async () => {
    vi.unstubAllEnvs();
    await rm(base, { recursive: true, force: true });
  });
  await mkdir(join(root, 'src'), { recursive: true });
  await mkdir(join(root, 'target'));
  const original = Buffer.from([0, 11, 22, 33, 255]);
  const paths = ['src/app.ts', 'target/program', 'original.png', 'data.sqlite'];
  for (const path of paths) await writeFile(join(root, path), original);
  const check = async () => {
    for (const path of paths) expect(await readFile(join(root, path))).toEqual(original);
  };
  const build = () =>
    withArtifactBuild(root, web, 'web', () => writeFile(join(root, web, 'index.html'), 'store'));
  const buildTest = () =>
    withArtifactBuild(root, test, 'test', () => writeFile(join(root, test, 'results.json'), '{}'));
  const policy = (config: object) =>
    writeFile(join(root, 'srijika.storage.json'), JSON.stringify({ version: 1, ...config }));
  const preview = () => artifactInventory(root, all);
  const stage = async () => stageArtifacts(root, (await preview()).revision, all);
  return { root, base, build, buildTest, check, preview, stage, policy };
}

it('requires an exact reviewed preview with no active leases, replacements or policy drift', async () => {
  const { root, build, preview, policy, check } = await setup();
  await build();
  const before = await preview();
  await withArtifactRead(root, web, async () => {
    await expect(stageArtifacts(root, before.revision, all)).rejects.toThrow(/preview/);
  });
  await expect(stageArtifacts(root, before.revision, all)).rejects.toThrow(/preview/);
  const other = await preview();
  await policy({ exclude: [web] });
  expect((await preview()).selected).toEqual([]);
  await expect(stageArtifacts(root, other.revision, all)).rejects.toThrow(/preview/);
  await policy({ minAgeDays: 7 });
  await expect(preview()).rejects.toThrow(/retention/);
  await policy({});
  const changed = await preview();
  const path = join(root, web, 'index.html');
  await rename(path, join(root, 'old'));
  await writeFile(path, 'store');
  await expect(stageArtifacts(root, changed.revision, all)).rejects.toThrow(/preview/);
  expect(await readFile(path, 'utf8')).toBe('store');
  await check();
});

it('stages only verified outputs, protects occupied paths and restores only in the original project', async () => {
  const { root, base, build, stage, check, policy } = await setup();
  await build();
  const result = await stage();
  expect(result).toMatchObject({ removedBytes: 0, stagedBytes: 5 });
  await expect(storagePreflight(root, 10)).rejects.toThrow(/pending/);
  const other = join(base, 'other');
  await mkdir(other);
  await expect(finishArtifacts(other, 'restore', result.restoreReview!)).rejects.toThrow();
  await expect(finishArtifacts(root, 'purge', result.restoreReview!)).rejects.toThrow();
  await mkdir(join(root, web));
  await writeFile(join(root, web, 'source.ts'), 'mine');
  await expect(finishArtifacts(root, 'restore', result.restoreReview!)).rejects.toThrow();
  expect(await readFile(join(root, web, 'source.ts'), 'utf8')).toBe('mine');
  await rename(join(root, web), join(root, 'protected'));
  await policy({ exclude: [web] });
  const status = await artifactStatus(root);
  if (!status.pending) throw new Error();
  expect(status.purgeReview).toBeNull();
  await expect(finishArtifacts(root, 'purge', result.purgeReview!)).rejects.toThrow();
  await finishArtifacts(root, 'restore', status.restoreReview!);
  expect(await readFile(join(root, web, 'index.html'), 'utf8')).toBe('store');
  expect(await artifactStatus(root)).toEqual({ pending: false });
  await check();
});

it('recovers a partially moved transaction and refuses to purge linked or extra files', async () => {
  const { root, base, build, buildTest, stage, check } = await setup();
  await build();
  await buildTest();
  const result = await stage();
  const moved = join(root, '.srijika/recovery-' + result.id, '0');
  const path = result.entries[0]!.directory;
  await rename(moved, join(root, path));
  const status = await artifactStatus(root);
  if (!status.pending) throw new Error();
  expect(status.purgeReview).toBeNull();
  await finishArtifacts(root, 'restore', status.restoreReview!);
  const next = await stage();
  const slot = join(root, '.srijika/recovery-' + next.id, '0');
  await writeFile(join(slot, 'extra.sqlite'), 'keep');
  await expect(finishArtifacts(root, 'purge', next.purgeReview!)).rejects.toThrow();
  expect(await readFile(join(slot, 'extra.sqlite'), 'utf8')).toBe('keep');
  await unlink(join(slot, 'extra.sqlite'));
  const original = join(slot, next.entries[0]!.files[0]!.name);
  await link(original, join(base, 'shared'));
  await expect(finishArtifacts(root, 'purge', next.purgeReview!)).rejects.toThrow();
  expect(await readFile(original)).toEqual(await readFile(join(base, 'shared')));
  await check();
});

it('resumes an interrupted purge only with fresh approval of the remaining files', async () => {
  const { base, root, stage, check } = await setup();
  await withArtifactBuild(root, web, 'web', async () => {
    await writeFile(join(root, web, 'index.html'), 'summary');
    await writeFile(join(root, web, 'bundle.js'), 'report');
  });
  const old = await stage();
  const files = await readdir(base, { recursive: true });
  const pending = join(
    base,
    files.find((name) => name.endsWith('cleanup.json'))!,
  );
  const row = JSON.parse(await readFile(pending, 'utf8')) as Record<string, unknown>;
  await writeFile(pending, JSON.stringify({ ...row, phase: 'purging' }));
  await unlink(join(root, '.srijika/recovery-' + old.id, '0', 'index.html'));
  const status = await artifactStatus(root);
  if (!status.pending) throw new Error();
  expect(status.restoreReview).toBeNull();
  expect(status.stagedBytes).toBe(6);
  await expect(finishArtifacts(root, 'purge', old.purgeReview!)).rejects.toThrow();
  expect((await finishArtifacts(root, 'purge', status.purgeReview!)).removedBytes).toBe(6);
  await check();
});

it('blocks builds before invoking callbacks on quota pressure, missing estimates and low space', async () => {
  const { root, policy, build, check } = await setup();
  await build();
  await policy({ maxBytes: 6 });
  const run = vi.fn(() => writeFile(join(root, test, 'results.json'), '{}'));
  await expect(withArtifactBuild(root, test, 'test', run)).rejects.toThrow(/estimate/);
  await expect(withArtifactBuild(root, test, 'test', run, 2)).rejects.toThrow(/quota/);
  await policy({ minFreeBytes: Number.MAX_SAFE_INTEGER, buildBytes: 2 });
  expect((await artifactInventory(root)).lowSpace).toBe(true);
  await expect(withArtifactBuild(root, test, 'test', run)).rejects.toThrow(/Insufficient/);
  await expect(storagePreflight(root, Number.MAX_SAFE_INTEGER)).rejects.toThrow(/Insufficient/);
  expect(run).not.toHaveBeenCalled();
  await mkdir(join(root, '.git'));
  await policy({ maxBytes: 7, buildBytes: 2 });
  await withArtifactBuild(root, test, 'test', run);
  expect(run).toHaveBeenCalledTimes(1);
  expect((await artifactInventory(root)).bytes).toBe(7);
  await check();
});

it('keeps staging recoverable until a separate explicit purge and records both actions', async () => {
  const { root, base, build, check } = await setup();
  await build();
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  onTestFinished(() => log.mockRestore());
  const cli = async (...args: string[]) => {
    expect(await runSrijikaCli(['artifacts', ...args, '--project', root, '--json'])).toBe(0);
    return JSON.parse(String(log.mock.lastCall?.[0])) as Record<string, unknown>;
  };
  const args = ['--min-age-days', '0'];
  const report = await cli('preview', ...args);
  await expect(cli('apply', String(report['revision']), ...args, ...args)).rejects.toThrow();
  const result = await cli('apply', String(report['revision']), ...args);
  expect(result['removedBytes']).toBe(0);
  const status = await cli('status');
  expect(status['stagedBytes']).toBe(5);
  const purged = await cli('purge', String(status['purgeReview']));
  expect(purged['removedBytes']).toBe(5);
  expect(await cli('status')).toEqual({ pending: false });
  const files = await readdir(base, { recursive: true });
  for (const row of [result, purged])
    expect(files.some((path) => path.endsWith('audit-' + String(row['receipt']) + '.json'))).toBe(
      true,
    );
  await check();
});

it.skipIf(!process.env['SRIJIKA_STORAGE_BENCHMARK'])(
  'measures disposable web and Cargo rebuilds',
  async () => {
    const { base, root, stage, check, preview } = await setup();
    const src = join(base, 'crate');
    await mkdir(join(src, 'src'), { recursive: true });
    await writeFile(
      join(src, 'Cargo.toml'),
      '[package]\nname = "demo"\nversion = "0.1.0"\nedition = "2021"\n',
    );
    await writeFile(join(src, 'src/main.rs'), 'fn main() { println!("receipt"); }\n');
    const free = async () => {
      const { bavail, bsize } = await statfs(root);
      return bavail * bsize;
    };
    const build = async (round: string) => {
      const start = performance.now();
      await withArtifactBuild(root, web, 'web', async () => {
        const js = ts.transpileModule(
          "const title:string = '" + 'a'.repeat(1024 * 1024) + "';document.title=title;",
          { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
        ).outputText;
        await writeFile(join(root, web, 'bundle.js'), js);
        await writeFile(join(root, web, 'index.html'), '<script src="bundle.js"></script>');
      });
      const elapsed = performance.now();
      await withArtifactBuild(root, cargo, 'cargo', async () => {
        const out = join(base, round);
        await promisify(execFile)('cargo', ['build', '--offline', '--target-dir', out], {
          cwd: src,
        });
        await copyFile(
          join(out, 'debug', process.platform === 'win32' ? 'demo.exe' : 'demo'),
          join(root, cargo, 'program'),
        );
      });
      return { webMs: elapsed - start, cargoMs: performance.now() - elapsed };
    };
    const initial = await build('first');
    const report = await preview();
    const before = await free();
    const result = await stage();
    const afterStage = await free();
    expect(result.stagedBytes).toBe(report.plannedBytes);
    const final = await finishArtifacts(root, 'purge', result.purgeReview!);
    const afterPurge = await free();
    const rebuild = await build('second');
    console.info({
      initial,
      rebuild,
      before,
      afterStage,
      afterPurge,
      delta: afterPurge - afterStage,
      retainedBytes: result.stagedBytes,
      removedBytes: final.removedBytes,
      allocatedBytes: report.allocatedBytes,
    });
    expect(final.removedBytes).toBe(report.plannedBytes);
    expect((await preview()).owned).toHaveLength(2);
    await check();
  },
  60000,
);
