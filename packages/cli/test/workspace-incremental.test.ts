import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { runSrijikaCli } from '../src/cli.js';

interface Result {
  passed: boolean;
  layers: { app: string; layer: string; status: string; reused?: boolean; details: string[] }[];
}

async function fixture() {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'strict-incremental-')));
  const root = join(parent, 'shop');
  vi.stubEnv('CI', '');
  vi.stubEnv('XDG_CACHE_HOME', parent);
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  onTestFinished(async () => {
    vi.unstubAllEnvs();
    log.mockRestore();
    await rm(parent, { recursive: true, force: true });
  });
  const set = (name: string, content: string) => writeFile(join(root, name), content);
  const ids = ['api', 'admin', 'operations'];
  await mkdir(join(root, 'packages/client'), { recursive: true });
  await set('packages/client/index.ts', 'export const value = 1;');
  await set(
    'srijika.workspace.json',
    JSON.stringify({
      version: 2,
      packageManager: 'pnpm',
      apps: ids.map((id) => ({
        id,
        root: 'apps/' + id,
        kind: id === 'api' ? 'api' : 'next',
        host: 'localhost',
        mount: '/' + id,
        ...(id !== 'api' && { service: 'api' }),
      })),
    }),
  );
  for (const id of ids) {
    const app = 'apps/' + id + '/';
    await mkdir(join(root, app, 'src/features/orders'), { recursive: true });
    await set(
      app + 'package.json',
      JSON.stringify({
        name: id,
        dependencies: { '@workspace/api-client': 'workspace:*' },
      }),
    );
    await set(
      app + 'tsconfig.json',
      JSON.stringify({
        compilerOptions: {
          strict: true,
          exactOptionalPropertyTypes: true,
          noUncheckedIndexedAccess: true,
          types: [],
          lib: ['es5'],
          skipLibCheck: true,
        },
        include: ['src'],
      }),
    );
    await set(app + 'src/features/orders/public.ts', 'export const value: number = 1;');
  }
  async function run(incremental = true) {
    const args = ['workspace', 'check', root, '--strict', '--json'];
    const code = await runSrijikaCli(incremental ? [...args, '--incremental'] : args);
    const report = JSON.parse(String(log.mock.lastCall?.[0])) as Result;
    expect(code).toBe(report.passed ? 0 : 1);
    const reused = report.layers.filter((check) => check.reused).map((check) => check.app);
    return { ...report, reused };
  }
  return { root, parent, run, ids, set };
}

it('reuses only proven checks and preserves failures after an unrelated edit', async () => {
  const { run, set, ids } = await fixture();
  expect(await run()).toMatchObject({ passed: true, reused: [] });
  expect(await run()).toMatchObject({ passed: true, reused: ids });
  const file = 'apps/admin/src/features/orders/public.ts';
  await set(file, 'export const value: number = "wrong";');
  const failure = await run();
  expect(failure).toMatchObject({ passed: false, reused: ['api', 'operations'] });
  const admin = failure.layers.find((item) => item.app === 'admin');
  expect(admin?.details.join(' ')).toContain('TS2322');
  await set('apps/operations/src/features/orders/public.ts', 'export const price = 10;');
  expect(await run()).toMatchObject({ passed: false, reused: ['api'] });
  await set(file, 'export const value: number = 2;');
  expect(await run()).toMatchObject({ passed: true, reused: ['api', 'operations'] });
  await set('packages/client/index.ts', 'export const value = 2;');
  expect((await run()).reused).toEqual([]);
  await set('pnpm-lock.yaml', 'lockfileVersion: 9.0\n');
  expect((await run()).reused).toEqual([]);
  await set('tsconfig.base.json', '{}');
  expect((await run()).reused).toEqual([]);
  expect((await run()).reused).toEqual(ids);
}, 30000);

it('falls back for unreadable inputs, damaged records, CI and the default release gate', async () => {
  const { parent, run, ids, set } = await fixture();
  expect((await run()).passed).toBe(true);
  const cache = join(parent, '.srijika-graph-cache');
  const entries = await readdir(cache);
  expect(entries).toHaveLength(ids.length);
  for (const entry of entries) {
    expect(await readFile(join(cache, entry), 'utf8')).toMatch(/^[0-9a-f]{64}$/);
    await writeFile(join(cache, entry), 'truncated');
  }
  expect((await run()).reused).toEqual([]);
  expect((await run()).reused).toEqual(ids);
  expect((await run(false)).reused).toEqual([]);
  vi.stubEnv('CI', 'true');
  expect((await run()).reused).toEqual([]);
  vi.stubEnv('CI', '');
  await set('packages/client/large.ts', ' '.repeat(4 * 1024 * 1024 + 1));
  expect(await run()).toMatchObject({ passed: true, reused: [] });
}, 30000);

it('rechecks dependencies resolved outside the source tree even for same-size changes', async () => {
  const { root, set, run, ids } = await fixture();
  const dependency = 'apps/operations/node_modules/pricing';
  await mkdir(join(root, dependency), { recursive: true });
  await set(dependency + '/package.json', JSON.stringify({ name: 'pricing', types: 'index.d.ts' }));
  await set(dependency + '/index.d.ts', 'export declare const price: number;');
  await set(
    'apps/operations/src/features/orders/public.ts',
    "import { price } from 'pricing'; export const total: number = price;",
  );
  expect(await run()).toMatchObject({ passed: true, reused: [] });
  expect((await run()).reused).toEqual(ids);
  await set(dependency + '/index.d.ts', 'export declare const price: string;');
  expect(await run()).toMatchObject({ passed: false, reused: ['api', 'admin'] });
  await expect(runSrijikaCli(['workspace', 'check', root, '--incremental'])).rejects.toThrow(
    /Unknown option/,
  );
}, 30000);
