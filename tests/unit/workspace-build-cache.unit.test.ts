import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, realpath, writeFile, readFile, rm, readdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect, onTestFinished, vi } from 'vitest';
import {
  planWorkspaceBuild,
  runWorkspaceBuild,
  initializeBackend,
} from '../../packages/developer-engine/src';

it('restores real OpenAPI output only with reviewed cache settings and unchanged inputs', async () => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'real-build-')));
  const root = join(base, 'shop');
  vi.stubEnv('XDG_STATE_HOME', base);
  onTestFinished(async () => {
    vi.unstubAllEnvs();
    await rm(base, { recursive: true, force: true });
  });
  await mkdir(join(root, 'api'), { recursive: true });
  await initializeBackend(join(root, 'api'), 'sqlite');
  const orders = join(root, 'api/src/features/orders');
  await mkdir(orders);
  await writeFile(
    join(orders, 'orders.resource.ts'),
    "export default { id:'orders', fields:{id:{type:'uuid',primary:true},note:{type:'text'}},operations:{list:{policy:'reader'}}} as const;\n",
  );
  await writeFile(
    join(root, 'srijika.workspace.json'),
    JSON.stringify({ version: 3, apps: [{ id: 'api', root: 'api', kind: 'api' }] }),
  );
  const options = { cache: 'local' as const, full: true };
  const run = async (status: string) => {
    const start = performance.now();
    const plan = await planWorkspaceBuild(root, options);
    const action = await runWorkspaceBuild(root, { ...options, planId: plan.planId });
    expect(action, JSON.stringify(action)).toMatchObject({
      passed: true,
      results: [{ id: 'api', status }],
    });
    return {
      file: join(root, plan.targets[0]!.output!.root, 'openapi.json'),
      ms: performance.now() - start,
    };
  };
  const clean = await planWorkspaceBuild(root, { full: true });
  await expect(runWorkspaceBuild(root, { ...options, planId: clean.planId })).rejects.toThrow(
    /plan changed/,
  );
  const first = await run('built');
  const bytes = await readFile(first.file, 'utf8');
  await rm(first.file);
  const warm = await run('restored');
  expect(await readFile(warm.file, 'utf8')).toBe(bytes);
  expect((await stat(warm.file)).nlink).toBe(1);
  await writeFile(join(root, 'package-lock.json'), '{}');
  const invalid = await run('built');
  expect(invalid.file).not.toEqual(first.file);
  expect(await readFile(invalid.file, 'utf8')).toBe(bytes);
  const cache = join(root, '.srijika/artifacts/cache');
  const entries = await readdir(cache);
  expect(entries).toHaveLength(2);
  let peak = 0;
  for (const id of entries)
    for (const name of await readdir(join(cache, id)))
      peak += (await stat(join(cache, id, name))).size;
  if (process.env['SRIJIKA_BUILD_BENCHMARK'] === '1')
    console.log({
      cold: first.ms,
      restored: warm.ms,
      invalidated: invalid.ms,
      peak,
      size: Buffer.byteLength(bytes),
    });
  await writeFile(invalid.file, 'my draft');
  const reviewed = await planWorkspaceBuild(root, options);
  expect((await runWorkspaceBuild(root, { ...options, planId: reviewed.planId })).passed).toBe(
    false,
  );
  expect(await readFile(invalid.file, 'utf8')).toBe('my draft');
  await writeFile(
    join(root, 'srijika.storage.json'),
    JSON.stringify({ version: 1, maxBytes: 128, buildBytes: 1024 }),
  );
  const limited = await planWorkspaceBuild(root, options);
  await expect(runWorkspaceBuild(root, { ...options, planId: limited.planId })).rejects.toThrow(
    /quota/,
  );
  expect(await readFile(invalid.file, 'utf8')).toBe('my draft');
}, 30000);

it('binds a cross-checkout restore to reciprocal Git metadata and matching content', async () => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'cache checkout ')));
  const root = join(base, 'main');
  const other = join(base, 'linked');
  vi.stubEnv('XDG_STATE_HOME', base);
  onTestFinished(async () => {
    vi.unstubAllEnvs();
    await rm(base, { recursive: true, force: true });
  });
  const api = join(root, 'api');
  await mkdir(api, { recursive: true });
  await initializeBackend(api, 'sqlite');
  const dir = join(api, 'src/features/orders');
  await mkdir(dir);
  await writeFile(
    join(dir, 'orders.resource.ts'),
    "export default { id:'orders',fields:{id:{type:'uuid',primary:true}},operations:{list:{policy:'reader'}}} as const;\n",
  );
  await writeFile(
    join(root, 'srijika.workspace.json'),
    JSON.stringify({ version: 3, apps: [{ id: 'api', root: 'api', kind: 'api' }] }),
  );
  const config = join(base, 'empty.config');
  await writeFile(config, '');
  const git = (...args: string[]) =>
    promisify(execFile)(
      'git',
      [
        '-c',
        'core.autocrlf=false',
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=fixture@example.invalid',
        ...args,
      ],
      { cwd: root, env: { ...process.env, GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: '1' } },
    );
  await git('init', '-q');
  await git('add', '.');
  await git('commit', '-qm', 'Record fixture');
  await git('worktree', 'add', '--detach', other, 'HEAD');
  const options = { cache: 'local' as const, full: true };
  const first = await planWorkspaceBuild(root, options);
  const built = await runWorkspaceBuild(root, { ...options, planId: first.planId });
  expect(built).toMatchObject({ passed: true, results: [{ status: 'built' }] });
  const shared = { ...options, cacheFrom: root };
  const next = await planWorkspaceBuild(other, shared);
  expect(next.targets[0]!.inputRevision).toBe(first.targets[0]!.inputRevision);
  const restored = await runWorkspaceBuild(other, { ...shared, planId: next.planId });
  expect(restored).toMatchObject({ passed: true, results: [{ status: 'restored' }] });
  const output = first.targets[0]!.output!.root + '/openapi.json';
  expect(await readFile(join(other, output), 'utf8')).toEqual(
    await readFile(join(root, output), 'utf8'),
  );
}, 30000);
