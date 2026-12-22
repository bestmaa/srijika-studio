import { mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runSrijikaCli } from '../src/cli.js';

let root: string;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'module-targets-')));
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

async function output(...args: string[]): Promise<unknown> {
  const log = vi.mocked(console.log);
  log.mockClear();
  expect(await runSrijikaCli([...args, '--json'])).toBe(0);
  expect(log).toHaveBeenCalledTimes(1);
  return JSON.parse(String(log.mock.lastCall?.[0]));
}

const native = (kind: string, ...requires: string[]) => ({
  kind,
  requires: ['builtin', ...requires],
  ui: false,
});

it('publishes the module matrix without selecting a project or installing files', async () => {
  const unsupported = { kind: 'unsupported', requires: [], ui: false };
  const catalog = [
    ['auth', 2, [], native('builtin')],
    ['roles', 2, ['auth'], native('builtin')],
    ['audit', 1, ['roles'], native('builtin')],
    ['settings', 1, ['roles'], native('operations')],
    ['file-upload', 2, ['roles'], native('operations', 'files')],
    ['notifications', 2, ['roles'], native('operations', 'delivery')],
    ['reporting', 1, ['roles'], native('operations')],
    ['inventory', 1, ['roles'], native('operations')],
    ['billing', 1, ['auth'], unsupported],
    ['payroll', 1, ['auth'], unsupported],
  ] as const;
  const modules = catalog.map(([name, version, depends, target]) => ({
    name,
    version,
    depends,
    targets: {
      typescript: {
        kind: 'routes',
        requires: [],
        ui: !['inventory', 'file-upload', 'billing', 'payroll'].includes(name),
      },
      go: target,
      rust: target,
      python: {
        ...target,
        optional: name === 'settings' ? ['cache'] : name === 'notifications' ? ['queue'] : [],
      },
    },
  }));
  const result = (await output('add', '--list')) as { modules: unknown[] };
  expect(result.modules).toHaveLength(modules.length);
  for (const entry of modules) expect(result.modules).toContainEqual(entry);
  const log = vi.mocked(console.log);
  log.mockClear();
  expect(await runSrijikaCli(['add', '--list'])).toBe(0);
  const text = log.mock.calls.flat().join(' ');
  for (const { name } of modules) expect(text).toContain(name);
  await expect(runSrijikaCli(['add', '--list', '--plan-id', 'unused'])).rejects.toThrow();
});

type Plan = {
  target: string;
  planId: string;
  applied: boolean;
  files: { path: string; status: string; source: string }[];
  migration: { command: string; directory: string; script: string; sql: string[] };
};

const tree = async (base: string) => (await readdir(base, { recursive: true })).sort();
const add = (workspace: string, name: string) => [
  'add',
  name,
  '--project',
  workspace,
  '--app',
  'api',
];
const create = (path: string, target: string, ...options: string[]) =>
  output(
    'backend',
    'workspace',
    'create',
    path,
    '--target',
    target,
    '--database',
    'sqlite',
    ...options,
  );

it.each([
  ['go', 'managed', 'settings.go'],
  ['rust', 'hybrid', 'mod.rs'],
] as const)(
  'previews and applies only reviewed %s source in a %s app',
  async (target, mode, entry) => {
    const workspace = join(root, 'shop');
    const api = join(workspace, 'apps/api');
    await create(workspace, target, '--mode', mode, '--auth', 'builtin', '--apps', 'admin');
    const before = await tree(workspace);
    const command = add(workspace, 'settings');
    const plan = (await output(...command, '--dry-run')) as Plan;
    expect(await tree(workspace)).toEqual(before);
    expect(plan).toMatchObject({
      target,
      applied: false,
      migration: {
        directory: api,
        command: 'srijika backend migrate plan . --target ' + target + ' --dry-run',
      },
    });
    const sql = plan.migration.script;
    expect(sql).toBe(plan.migration.sql.map((statement) => statement + ';\n').join(''));
    expect(sql).toContain('srijika_data_settings');
    const paths = plan.files.map((file) => file.path);
    expect(paths).toContain('apps/api/src/shared/modules/settings/' + entry);
    expect(paths).toContain('apps/api/src/features/settings/settings.resource.ts');
    expect(
      paths.filter((path) => /\.[cm]?tsx?$/.test(path) && !path.endsWith('.resource.ts')),
    ).toEqual([]);
    expect(await output(...command, '--plan-id', plan.planId)).toMatchObject({
      target,
      applied: true,
      planId: plan.planId,
    });
    for (const file of plan.files) {
      expect(await readFile(join(workspace, file.path), 'utf8')).toBe(file.source);
    }
    const migration = await output(
      'backend',
      'migrate',
      'plan',
      api,
      '--target',
      target,
      '--dry-run',
    );
    expect(migration).toMatchObject({ sql });
    const preview = (await output(...command)) as Plan;
    expect(preview.applied).toBe(false);
    expect(preview.files.filter((file) => file.status !== 'unchanged')).toEqual([]);
    expect(await readdir(api)).not.toContain('migrations');

    // Promotion updates the active driver and preserves the SQLite creation recipe.
    await writeFile(
      join(api, 'srijika.database.json'),
      JSON.stringify({ version: 1, driver: 'postgres' }),
    );
    const promoted = (await output(...command, '--dry-run')) as Plan;
    expect(promoted.migration).toMatchObject({ driver: 'postgres' });
    expect(promoted.migration.script).toContain('"srijika_data"."settings"');
    expect(promoted.planId).not.toBe(preview.planId);
    await expect(runSrijikaCli([...command, '--plan-id', preview.planId])).rejects.toThrow(/Stale/);
  },
  30000,
);

it('rejects unsupported native installs before creating module files', async () => {
  const workspace = join(root, 'native');
  await create(workspace, 'go', '--apps', 'admin');
  const before = await tree(workspace);
  await expect(runSrijikaCli([...add(workspace, 'settings'), '--ui', 'admin'])).rejects.toThrow(
    /ui|dashboard/i,
  );
  await expect(runSrijikaCli(add(workspace, 'file-upload'))).rejects.toThrow(/files/);
  await expect(runSrijikaCli(add(workspace, 'notifications'))).rejects.toThrow(/delivery/);
  expect(await tree(workspace)).toEqual(before);
  const custom = join(root, 'custom');
  await create(custom, 'rust', '--auth', 'custom');
  const untouched = await tree(custom);
  await expect(runSrijikaCli(add(custom, 'settings'))).rejects.toThrow(/builtin|built-in/);
  expect(await tree(custom)).toEqual(untouched);
}, 30000);
