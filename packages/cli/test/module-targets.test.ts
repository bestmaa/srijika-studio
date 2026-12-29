import { execFile } from 'node:child_process';
import { mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { planBackendMigration, runBackendMigrations } from '@srijika/developer-engine';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { tokens, withOrders } from '../../developer-engine/test/rust-operations.js';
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
  const code = await runSrijikaCli([...args, '--json']);
  expect(log).toHaveBeenCalledTimes(1);
  const result = String(log.mock.lastCall?.[0]);
  expect(code, result).toBe(0);
  return JSON.parse(result);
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
    ['payments', 1, ['auth'], unsupported],
    ['messaging', 1, ['auth'], unsupported],
    ['subscriptions', 1, ['auth'], unsupported],
    ['leaderboard', 1, ['auth'], unsupported],
    ['rewards', 1, ['auth'], unsupported],
    ['lobby', 1, ['auth'], unsupported],
  ] as const;
  const modules = catalog.map(([name, version, depends, target]) => ({
    name,
    version,
    depends,
    targets: {
      typescript: {
        kind: 'routes',
        requires: [],
        ui: ['auth', 'roles', 'audit', 'settings', 'notifications', 'reporting'].includes(name),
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
const projectOptions = (workspace: string) => ['--project', workspace, '--app', 'api'];
async function reviewChange(workspace: string, action: string, name: string) {
  const command = ['module', action, name, ...projectOptions(workspace)];
  const plan = (await output(...command)) as Plan;
  return output(...command, '--plan-id', plan.planId);
}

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

it.each([
  [
    'go',
    'settings.go',
    'consumer_windows.go',
    'package consumer\nimport _ "example.org/orders/src/shared/modules/settings"\n',
  ],
  ['rust', 'mod.rs', 'consumer.rs', 'use srijika_orders::modules::settings;\n'],
] as const)(
  'reviews %s native removal and ejection without editing the host',
  async (target, entry, consumer, code) => {
    const workspace = join(root, target);
    const api = join(workspace, 'apps/api');
    await create(workspace, target, '--auth', 'builtin', '--apps', 'admin');
    const project = projectOptions(workspace);
    const settings = 'apps/api/src/shared/modules/settings/' + entry;
    const install = (name: string) => reviewChange(workspace, 'install', name);
    await install('settings');
    const original = await readFile(join(workspace, settings), 'utf8');
    const lock = join(api, 'srijika.modules.json');
    const before = await readFile(lock, 'utf8');
    expect(await output('module', 'status', ...project)).toMatchObject({
      target,
      lifecycle: { remove: true, eject: true, enable: false, disable: false },
    });
    for (const action of ['enable', 'disable']) {
      await expect(runSrijikaCli(['module', action, 'settings', ...project])).rejects.toThrow(
        /host owns native operation dispatch/,
      );
    }
    await expect(runSrijikaCli(['module', 'eject', 'roles', ...project])).rejects.toThrow(
      /Identity/,
    );
    const dryRun = (await output('module', 'remove', 'settings', ...project)) as Plan;
    expect(dryRun.files).toContainEqual({ path: settings, status: 'remove' });
    expect(await readFile(lock, 'utf8')).toBe(before);
    const caller = join(api, consumer);
    await writeFile(caller, code);
    const log = vi.mocked(console.log);
    log.mockClear();
    expect(
      await runSrijikaCli(['module', 'impact', 'remove', 'settings', ...project, '--json']),
    ).toBe(1);
    const impact = JSON.parse(String(log.mock.lastCall?.[0])) as { blockers: string[] };
    expect(impact).not.toHaveProperty('planId');
    expect(impact.blockers.join(' ')).toContain(consumer);
    expect(await readFile(lock, 'utf8')).toBe(before);
    await rm(caller);
    if (target === 'rust') {
      const sibling = join(workspace, 'consumer.rs');
      for (const source of [
        'use srijika_orders::modules as managed; use managed::settings;',
        'use managed::{ /* shared */ settings };',
        'use managed:: /* re-export */ settings;',
        'use std::include as pull; pull!(concat!("alpha", "/extra.rs"));',
        'include ! { concat!(env!("ROOT"), "/extra.rs") }',
        'const CONTENT: &str = include_str![concat!(env!("BASE"), "/extra.rs")];',
        'use srijika_orders::modules as managed; use managed::*; fn check() { settings::read(); }',
      ]) {
        await writeFile(sibling, source);
        await expect(runSrijikaCli(['module', 'remove', 'settings', ...project])).rejects.toThrow(
          /consumer\.rs/,
        );
      }
      expect(await readFile(lock, 'utf8')).toBe(before);
      await rm(sibling);
    } else {
      const unrelated = join(workspace, 'helper.go');
      await writeFile(unrelated, 'package helper\n/* int flag = 1; */\nimport "C"\n');
      expect(await output('module', 'remove', 'settings', ...project)).toHaveProperty('planId');
      await writeFile(unrelated, 'package helper\nimport "C"\n' + code.split('\n')[1] + '\n');
      await expect(runSrijikaCli(['module', 'remove', 'settings', ...project])).rejects.toThrow(
        /helper\.go/,
      );
      await rm(unrelated);
    }
    const binding = join(workspace, 'srijika.bindings.json');
    await writeFile(binding, JSON.stringify({ file: settings }));
    await expect(runSrijikaCli(['module', 'remove', 'settings', ...project])).rejects.toThrow(
      /srijika.bindings.json/,
    );
    await rm(binding);
    const host = join(api, target === 'go' ? 'cmd/orders/module.go' : 'src/app.rs');
    const originalHost = await readFile(host, 'utf8');
    await output('module', 'remove', 'settings', ...project, '--plan-id', dryRun.planId);
    await expect(readFile(join(workspace, settings), 'utf8')).rejects.toMatchObject({
      code: 'ENOENT',
    });
    expect(await readFile(host, 'utf8')).toBe(originalHost);
    expect(await output('module', 'status', ...project)).toMatchObject({ retained: ['settings'] });
    await install('settings');
    const comment = '// project customization\n';
    await writeFile(join(workspace, settings), original + comment);
    const eject = (await output('module', 'eject', 'settings', ...project)) as Plan;
    expect(eject.files).toEqual([{ path: 'apps/api/srijika.modules.json', status: 'update' }]);
    await output('module', 'eject', 'settings', ...project, '--plan-id', eject.planId);
    await install('inventory');
    expect(await readFile(join(workspace, settings), 'utf8')).toBe(original + comment);
    const status = (await output('module', 'status', ...project)) as { modules: unknown[] };
    expect(status.modules).toContainEqual({
      name: 'settings',
      version: 1,
      enabled: true,
      ejected: true,
      dependencies: ['roles'],
      consumers: [],
    });
  },
  60000,
);

const exec = promisify(execFile);
for (const target of ['go', 'rust'] as const) {
  it.runIf(process.env['SRIJIKA_TEST_' + target.toUpperCase()] === '1')(
    'builds and dispatches the ' + target + ' host after native module removal and ejection',
    async () => {
      const workspace = join(root, 'shop');
      const api = join(workspace, 'apps/api');
      await create(workspace, target, '--auth', 'builtin', '--apps', 'admin');
      await reviewChange(workspace, 'install', 'settings');
      await reviewChange(workspace, 'install', 'inventory');
      await planBackendMigration(api, { target });
      await runBackendMigrations(api, 'apply');
      await reviewChange(workspace, 'eject', 'inventory');
      await reviewChange(workspace, 'remove', 'settings');
      const suffix = process.platform === 'win32' ? '.exe' : '';
      const cargo = resolve(process.env['CARGO_TARGET_DIR'] ?? root, 'module-lifecycle');
      const binary =
        target === 'go'
          ? join(root, 'orders' + suffix)
          : join(cargo, 'debug', 'srijika-orders' + suffix);
      const options = { cwd: workspace, timeout: 420000 };
      if (target === 'go') {
        const goOptions = {
          ...options,
          env: { ...process.env, CGO_ENABLED: '1', GOWORK: join(workspace, 'go.work') },
        };
        await exec(
          'go',
          ['build', '-mod=readonly', '-o', binary, './apps/api/cmd/orders'],
          goOptions,
        );
        await exec(
          'go',
          ['build', '-mod=readonly', './apps/api/src/shared/modules/...'],
          goOptions,
        );
      } else
        await exec(
          'cargo',
          [
            'build',
            '--quiet',
            '--locked',
            '--manifest-path',
            'apps/api/Cargo.toml',
            '--target-dir',
            cargo,
          ],
          options,
        );
      await withOrders(
        { binary, cwd: workspace, managed: api, url: '', tokens: tokens() },
        'direct',
        async (call) => {
          expect(await call('', 'GET', '/api/_modules/auth/status')).toMatchObject({
            status: 200,
            body: { data: { setup: true } },
          });
          expect((await call('', 'GET', '/api/_modules/settings')).status).toBe(404);
        },
      );
    },
    480000,
  );
}
