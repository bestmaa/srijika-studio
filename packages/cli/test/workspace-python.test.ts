import { execFile } from 'node:child_process';
import { mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  inspectBackendArchitecture,
  planBackendMigration,
  runBackendMigrations,
} from '@srijika/developer-engine';
import { runSrijikaCli } from '../src/cli.js';

const dep = process.env['SRIJIKA_TEST_FASTAPI'];
const selected = process.env['SRIJIKA_TEST_PYTHON'];
const python = selected === '1' ? 'python3' : selected;
const exec = promisify(execFile);
const contract = fileURLToPath(new URL('./python-workspace-contract.py', import.meta.url));
let work: string;
beforeEach(async () => {
  work = await realpath(await mkdtemp(join(tmpdir(), 'workspace-python-')));
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.stubEnv('DATABASE_URL', undefined);
  vi.stubEnv('MIGRATION_DATABASE_URL', undefined);
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(work, { recursive: true, force: true });
});
const create = (dir: string, ...flags: string[]) =>
  runSrijikaCli(['backend', 'workspace', 'create', dir, '--target', 'python', ...flags]);
const output = (): unknown => JSON.parse(String(vi.mocked(console.log).mock.lastCall?.[0]));

it('rejects incompatible profiles and previews SQLite without creating a destination', async () => {
  const dir = join(work, 'app');
  for (const args of [
    ['--adapter', 'custom', '--apps', 'storefront'],
    ['--adapter', 'none', '--apps', 'admin'],
    ['--adapter', 'asgi', '--apps', 'admin', '--auth', 'custom'],
    ['--mode', 'architecture-only', '--database', 'postgres'],
    ['--mode', 'architecture-only', '--auth', 'builtin'],
    ['--database', 'pglite'],
  ])
    await expect(create(dir, ...args)).rejects.toThrow();
  expect(await create(dir, '--adapter', 'asgi', '--apps', 'admin', '--dry-run')).toBe(0);
  const preview = output() as { migration: { sql: string } };
  expect(preview).toMatchObject({
    driver: 'sqlite',
    choice: { auth: 'builtin' },
  });
  expect(preview.migration.sql).toContain('orders');
  expect(await readdir(work)).toEqual([]);
}, 30000);

it('preserves the selected profile across creation and isolates external dependencies', async () => {
  const dir = join(work, 'first'),
    copy = join(work, 'second');
  expect(
    await create(
      dir,
      '--mode',
      'hybrid',
      '--database',
      'postgres',
      '--adapter',
      'fastapi',
      '--apps',
      'admin,shop',
    ),
  ).toBe(0);
  expect(
    await runSrijikaCli([
      'backend',
      'workspace',
      'create',
      copy,
      '--config',
      join(dir, 'srijika.backend.json'),
    ]),
  ).toBe(0);
  const files = await readdir(copy, { recursive: true, withFileTypes: true });
  for (const entry of files.filter((f) => f.isFile())) {
    const path = join(entry.parentPath, entry.name);
    expect(await readFile(path)).toEqual(await readFile(join(dir, path.slice(copy.length + 1))));
  }
  const deps = await readFile(join(dir, 'apps/api/requirements.txt'), 'utf8');
  expect(deps).toContain('psycopg[binary]');
  expect(deps).toContain('fastapi==');
  expect(await readFile(join(dir, 'apps/shop/app/page.jsx'), 'utf8')).toContain(
    '@workspace/api-client',
  );
  expect(await readFile(join(dir, 'apps/admin/lib/mode.js'), 'utf8')).toContain('true');
  expect(await readFile(join(dir, 'README.md'), 'utf8')).toContain('--generator python');
  const add = ['add', 'inventory', '--project', dir, '--app', 'api'];
  expect(await runSrijikaCli([...add, '--dry-run', '--json'])).toBe(0);
  const plan = output() as { planId: string; target: string };
  expect(plan.target).toBe('python');
  expect(await runSrijikaCli([...add, '--plan-id', plan.planId])).toBe(0);
  expect(
    await readFile(join(dir, 'apps/api/src/shared/modules/inventory/__init__.py'), 'utf8'),
  ).toContain('def move(');
}, 30000);

it.runIf(!!python && !!dep)(
  'adopts an existing Click application without changing its files',
  async () => {
    const path = join(work, 'main.py');
    const source =
      'import click\n\n@click.command()\ndef main() -> None:\n    click.echo("ready")\n\nif __name__ == "__main__":\n    main()\n';
    await writeFile(path, source);
    expect(
      await runSrijikaCli(['backend', 'check', work, '--architecture-only', '--target', 'python']),
    ).toBe(0);
    expect(await readdir(work)).toEqual(['main.py']);
    expect(await readFile(path, 'utf8')).toBe(source);
    const { stdout } = await exec(python!, [
      '-I',
      '-S',
      '-B',
      '-c',
      'import sys,runpy;sys.path.append(sys.argv.pop());runpy.run_path(sys.argv.pop(),run_name="__main__")',
      path,
      dep!,
    ]);
    expect(stdout.trim()).toBe('ready');
  },
  30000,
);

for (const [adapter, admin] of [
  ['none', false],
  ['custom', false],
  ['wsgi', false],
  ['wsgi', true],
  ['starter', true],
  ['asgi', false],
  ['fastapi', true],
] as const) {
  const packages = ['asgi', 'starter', 'fastapi'].includes(adapter);
  it.runIf(!!python && (!packages || !!dep))(
    'serves Python ' + adapter + (admin ? ' with admin' : ' without admin'),
    async () => {
      const dir = join(work, 'workspace'),
        api = join(dir, 'apps/api'),
        assets = join(work, 'dist');
      expect(
        await create(
          dir,
          '--mode',
          'hybrid',
          '--adapter',
          adapter,
          ...(admin ? ['--apps', 'admin'] : []),
        ),
      ).toBe(0);
      const src = await readdir(join(api, 'src'));
      expect(src.includes('panel.py')).toBe(admin);
      expect((await readdir(api)).includes('requirements.txt')).toBe(packages);
      if (packages) {
        const deps = await readFile(join(api, 'requirements.txt'), 'utf8');
        expect(deps.includes('fastapi==')).toBe(adapter === 'fastapi');
        expect(deps).not.toContain('psycopg');
      }
      expect((await inspectBackendArchitecture(api, 'python')).diagnostics).toEqual([]);
      const build = [
        'backend',
        'admin',
        'build',
        dir,
        '--mount',
        '/ops/desk',
        '--brand',
        'Test Kitchen',
        '--out',
        assets,
      ];
      if (admin) expect(await runSrijikaCli(build)).toBe(0);
      else await expect(runSrijikaCli(build)).rejects.toThrow();
      await planBackendMigration(api, { target: 'python' });
      await runBackendMigrations(api, 'apply');
      const { stdout } = await exec(
        python!,
        ['-I', '-S', '-B', contract, adapter, admin ? assets : '', packages ? dep! : ''],
        { cwd: api, timeout: 30000 },
      );
      if (adapter === 'none' || adapter === 'custom') expect(stdout.trim()).toMatch(/^200\b/);
      else expect(stdout.trim()).toContain('Verified Python entry point and shutdown.');
    },
    60000,
  );
}
