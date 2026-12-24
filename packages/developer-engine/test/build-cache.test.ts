import { mkdir, readFile, realpath, mkdtemp, rm, writeFile, link, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it, onTestFinished, vi } from 'vitest';
import { digest } from '../src/backend/impact.js';
import { localBuildCache, artifactKey } from '../src/build-cache.js';
import { withArtifactBuild } from '../src/artifact-io.js';

async function fixture() {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'artifact-check-')));
  vi.stubEnv('XDG_STATE_HOME', base);
  onTestFinished(async () => {
    vi.unstubAllEnvs();
    await rm(base, { recursive: true, force: true });
  });
  const manifest = JSON.stringify({ openapi: '3.1.0', paths: { '/api/orders': { get: {} } } });
  async function setup(folder: string, input = 'one') {
    const workspaceRoot = join(base, folder);
    const appRoot = join(workspaceRoot, 'api');
    const inputRevision = digest(input);
    const root = 'api/.srijika/build/' + inputRevision;
    const file = join(workspaceRoot, root, 'openapi.json');
    await mkdir(join(workspaceRoot, root), { recursive: true });
    const target = {
      id: 'api',
      kind: 'api' as const,
      root: 'api',
      inputRevision,
      dependencies: ['shared'],
      reasons: [],
      check: ['strict'],
      build: 'openapi' as const,
      output: { root, files: ['openapi.json'] },
    };
    const restore = vi.fn(async (body: string) => {
      await writeFile(file, body);
    });
    const job = { workspaceRoot, appRoot, target, toolchain: ['compiler-1'], restore };
    const location = join(workspaceRoot, '.srijika/artifacts/cache', artifactKey(job));
    const build = vi.fn(async () => {
      await writeFile(file, manifest);
    });
    const run = (from?: string) => localBuildCache(from)(job, build);
    return { file, job, location, build, run };
  }
  return { setup, manifest };
}

it('compares deterministic output and invalidates by inputs, dependency, configuration and compiler', async () => {
  const { setup, manifest } = await fixture();
  const { run, job, file, location, build } = await setup('shop');
  const start = performance.now();
  expect(await run()).toBe('built');
  const cold = performance.now() - start;
  await rm(file);
  const warmStart = performance.now();
  for (let i = 0; i < 5; i++) expect(await run()).toBe('restored');
  const warm = (performance.now() - warmStart) / 5;
  expect(build).toHaveBeenCalledTimes(1);
  expect(digest(await readFile(file, 'utf8'))).toBe(digest(manifest));
  const edited = await setup('shop', 'changed dependency content');
  const changed = performance.now();
  expect(await edited.run()).toBe('built');
  const invalidated = performance.now() - changed;
  const bytes =
    (await stat(join(location, 'metadata.json'))).size +
    (await stat(join(location, 'archive.bin'))).size;
  if (process.env['SRIJIKA_BUILD_BENCHMARK'] === '1')
    console.log({ cold, warm, invalidated, bytes });
  job.target.dependencies.push('other');
  expect(await run()).toBe('built');
  job.toolchain.push('compiler-2');
  expect(await run()).toBe('built');
  job.target.check.push('ownership');
  expect(await run()).toBe('built');
  vi.stubEnv('TZ', 'Etc/GMT+3');
  expect(await run()).toBe('built');
  expect(await run()).toBe('restored');
});

it('never restores a failed build, interrupted publication or corrupted file', async () => {
  const { setup } = await fixture();
  const { job, run, location } = await setup('shop');
  await expect(
    localBuildCache()(job, () => Promise.reject(new Error('compiler failed'))),
  ).rejects.toThrow('compiler failed');
  expect(await run()).toBe('built');
  await writeFile(join(location, 'archive.bin'), '{"openapi":"3.1","paths":{}}');
  expect(await run()).toBe('built');
  expect(job.restore).not.toHaveBeenCalled();
  const second = await setup('partial');
  const dir = '.srijika/artifacts/cache/' + artifactKey(second.job);
  await expect(
    withArtifactBuild(second.job.workspaceRoot, dir, 'cache', async () => {
      await writeFile(join(second.location, 'archive.bin'), 'incomplete');
      throw new Error('interrupted');
    }),
  ).rejects.toThrow('interrupted');
  expect(await second.run()).toBe('built');
  expect(second.job.restore).not.toHaveBeenCalled();
});

it('rejects shared links, excluded content, unsupported jobs and unavailable restore writes', async () => {
  const { setup } = await fixture();
  const { run, location, build, job } = await setup('shop');
  await run();
  job.restore.mockRejectedValueOnce(new Error('hand edit'));
  await expect(run()).rejects.toThrow('hand edit');
  expect(build).toHaveBeenCalledTimes(1);
  await link(join(location, 'archive.bin'), join(job.workspaceRoot, 'shared'));
  expect(await run()).toBe('built');
  const restricted = await setup('restricted');
  await writeFile(
    join(restricted.job.appRoot, 'srijika.disclosure.json'),
    '{"version":1,"excludeText":["orders"]}',
  );
  expect(await restricted.run()).toBe('built');
  expect(await restricted.run()).toBe('built');
  const nonrepeatable = { ...job, target: { ...job.target, build: 'script' as const } };
  expect(await localBuildCache()(nonrepeatable, build)).toBe('built');
});

it('publishes one complete entry under contention and isolates projects', async () => {
  const { setup, manifest } = await fixture();
  const one = await setup('one');
  await Promise.all(Array.from({ length: 5 }, () => one.run()));
  expect(await one.run()).toBe('restored');
  expect(await readFile(join(one.location, 'archive.bin'), 'utf8')).toBe(manifest);
  const two = await setup('two');
  expect(await two.run()).toBe('built');
  await expect(two.run(one.job.workspaceRoot)).rejects.toThrow();
});

it('shares only on explicit selection and checks both directions of a worktree link', async () => {
  const { setup } = await fixture();
  const a = await setup('main');
  const b = await setup('linked');
  const store = join(a.job.workspaceRoot, '.git');
  const admin = join(store, 'worktrees', 'linked');
  const gitFile = join(b.job.workspaceRoot, '.git');
  await mkdir(admin, { recursive: true });
  for (const dir of [admin, store]) await writeFile(join(dir, 'HEAD'), 'a'.repeat(40));
  await writeFile(join(admin, 'gitdir'), gitFile + '\n');
  await writeFile(join(admin, 'commondir'), '../..\n');
  await writeFile(gitFile, 'gitdir: ' + admin + '\n');
  expect(await a.run()).toBe('built');
  expect(await b.run(a.job.workspaceRoot)).toBe('restored');
  expect(await b.run()).toBe('built');
  await writeFile(join(admin, 'gitdir'), join(store, 'other'));
  await expect(b.run(a.job.workspaceRoot)).rejects.toThrow('Unverified worktree');
});
