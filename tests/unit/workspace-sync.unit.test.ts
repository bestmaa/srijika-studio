import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { runSrijikaCli } from '../../packages/cli/src/cli';
import { syncMixedWorkspace } from '../../packages/developer-engine/src/workspace-sync';

const registry = 'srijika.workspace.json';
async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'sync-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const path = (file: string) => join(root, file);
  async function write(file: string, value: unknown = {}) {
    await mkdir(dirname(path(file)), { recursive: true });
    await writeFile(path(file), typeof value === 'string' ? value : JSON.stringify(value));
  }
  async function snapshot() {
    const entries = await readdir(root, { recursive: true, withFileTypes: true });
    const saved = new Map<string, string>();
    for (const entry of entries.filter((e) => e.isFile())) {
      const file = join(entry.parentPath, entry.name);
      saved.set(relative(root, file), await readFile(file, 'utf8'));
    }
    return async () => {
      const after = await readdir(root, { recursive: true, withFileTypes: true });
      const changed = new Set(saved.keys());
      for (const entry of after.filter((e) => e.isFile())) {
        const file = join(entry.parentPath, entry.name);
        const key = relative(root, file);
        if (saved.get(key) === (await readFile(file, 'utf8'))) changed.delete(key);
        else changed.add(key);
      }
      return [...changed];
    };
  }
  const preview = () => syncMixedWorkspace({ root });
  const apply = (revision: string) => syncMixedWorkspace({ root, apply: revision });
  return { root, path, write, snapshot, preview, apply };
}

it.each(['npm', 'pnpm', 'yarn', 'bun', 'cargo'])(
  'previews a no-op and adds one app in a %s workspace',
  async (manager) => {
    const { write, snapshot, preview, apply } = await fixture();
    const patterns = ['packages/*', '!packages/ignored'];
    if (manager === 'cargo') {
      await write(
        'Cargo.toml',
        '[workspace]\nmembers=["packages/*"]\nexclude=["packages/ignored"]',
      );
      for (const id of ['shared', 'ignored'])
        await write('packages/' + id + '/Cargo.toml', '[package]\nname="' + id + '"');
    } else {
      await write('package.json', {
        private: true,
        packageManager: manager + '@1.0.0',
        workspaces:
          manager === 'yarn'
            ? { packages: patterns }
            : manager === 'pnpm'
              ? ['others/*']
              : patterns,
      });
      if (manager === 'pnpm')
        await write(
          'pnpm-workspace.yaml',
          "packages:\n  - 'packages/*'\n  - '!packages/ignored'\n",
        );
      for (const id of ['shared', 'ignored'])
        await write('packages/' + id + '/package.json', { name: id });
      await write('others/ignored/package.json');
    }
    await write('apps/site/srijika.config.json');
    await write('apps/site/fixture/srijika.browser.json');
    await write('node_modules/example/srijika.database.json');
    const before = await snapshot();
    const first = await preview();
    expect(first.added).toEqual([
      { kind: 'react', root: 'apps/site', id: 'apps-site' },
      { kind: 'package', root: 'packages/shared', id: 'packages-shared' },
    ]);
    expect(await before()).toEqual([]);
    await apply(first.revision);
    expect(await before()).toEqual([registry]);
    const unchanged = await snapshot();
    const measure = async () => {
      if (!process.env['SRIJIKA_SYNC_BENCHMARK']) return;
      const times = [];
      for (let i = 0; i < 5; i++) {
        const start = performance.now();
        await preview();
        times.push(performance.now() - start);
      }
      return times.sort((a, b) => a - b)[2]!.toFixed(2);
    };
    const same = await preview();
    const noop = await measure();
    expect((await apply(same.revision)).changedFiles).toEqual([]);
    expect(await unchanged()).toEqual([]);
    await write('apps/orders/srijika.database.json');
    const changed = await snapshot();
    const next = await preview();
    const addition = await measure();
    expect(next.added).toEqual([{ id: 'apps-orders', kind: 'api', root: 'apps/orders' }]);
    expect(await changed()).toEqual([]);
    expect((await apply(next.revision)).changedFiles).toEqual([registry]);
    expect(await changed()).toEqual([registry]);
    expect((await preview()).changedFiles).toEqual([]);
    if (process.env['SRIJIKA_SYNC_BENCHMARK']) console.info(manager, { noop, addition });
  },
);

it('requires a reviewed move, retains custom fields and packages, and proposes removals', async () => {
  const { root, path, write, snapshot, preview, apply } = await fixture();
  const old = {
    id: 'catalog',
    kind: 'api',
    root: 'apps/orders',
    databaseRef: 'orders-db',
    mount: '/api',
    editor: { label: 'Orders', color: '#aa5511' },
  };
  const shared = { id: 'contracts', kind: 'package', root: 'types', editor: { label: 'Shared' } };
  await write(registry, { version: 3, apps: [old, shared] });
  await write('types/go.mod', 'module types');
  await write('apps/orders/srijika.database.json');
  await rename(path('apps/orders'), path('apps/sales'));
  const changes = await snapshot();
  const uncertain = await preview();
  expect(uncertain.conflicts.join()).toContain('--move catalog=');
  await expect(apply(uncertain.revision)).rejects.toThrow(/conflict/);
  await expect(syncMixedWorkspace({ root, move: 'catalog=../unknown' })).rejects.toThrow(/Move/);
  const request = { root, move: 'catalog=apps/sales' };
  const pending = await syncMixedWorkspace(request);
  expect(pending.moved).toEqual([{ id: 'catalog', from: 'apps/orders', to: 'apps/sales' }]);
  await expect(apply(pending.revision)).rejects.toThrow(/Preview/);
  expect(await changes()).toEqual([]);
  await syncMixedWorkspace({ ...request, apply: pending.revision });
  expect(JSON.parse(await readFile(path(registry), 'utf8'))).toEqual({
    version: 3,
    apps: [{ ...old, root: 'apps/sales' }, shared],
  });
  await rm(path('apps/sales'), { recursive: true });
  const removed = await preview();
  expect(removed.removed).toEqual([{ ...old, root: 'apps/sales' }]);
  await apply(removed.revision);
  expect(JSON.parse(await readFile(path(registry), 'utf8'))).toEqual({
    version: 3,
    apps: [shared],
  });
});

it('keeps a nested service intact and rejects stale CLI previews without changing files', async () => {
  const { root, write, snapshot, preview, apply } = await fixture();
  await write('shop/' + registry, {
    version: 2,
    packageManager: 'pnpm',
    apps: [{ id: 'api', kind: 'api', root: 'apps/api', mount: '/api', host: 'localhost' }],
  });
  await write('shop/apps/api/package.json');
  await write('shop/apps/api/srijika.database.json');
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  onTestFinished(() => log.mockRestore());
  const args = ['workspace', 'sync', root, '--json'];
  expect(await runSrijikaCli(args)).toBe(0);
  const plan = JSON.parse(String(log.mock.lastCall?.[0])) as Awaited<ReturnType<typeof preview>>;
  expect(plan.added).toEqual([{ id: 'shop', root: 'shop', kind: 'service' }]);
  await expect(runSrijikaCli([...args, '--apply'])).rejects.toThrow(/requires/);
  await expect(
    runSrijikaCli([...args, '--apply', 'old', '--apply', plan.revision]),
  ).rejects.toThrow(/Duplicate/);
  await write('apps/browser/srijika.browser.json');
  const changes = await snapshot();
  await expect(runSrijikaCli([...args, '--apply', plan.revision])).rejects.toThrow(/Preview/);
  expect(await changes()).toEqual([]);
  expect(await runSrijikaCli([...args, '--apply', (await preview()).revision])).toBe(0);
  expect(await changes()).toEqual([registry]);
  const old = await preview();
  await write('package.json', { workspaces: ['apps/*'] });
  await expect(apply(old.revision)).rejects.toThrow(/Preview/);
  const edited = await preview();
  await write(registry, { version: 3, apps: [{ id: 'custom', kind: 'service', root: 'shop' }] });
  await expect(apply(edited.revision)).rejects.toThrow(/Preview/);
});

it('blocks duplicate IDs, missing members, and disappeared markers', async () => {
  const { write, preview, apply, snapshot } = await fixture();
  await write('app_one/srijika.browser.json');
  await write('app-one/srijika.database.json');
  await write('package.json', { workspaces: ['apps/missing'] });
  await write('former/src.ts', 'export const valid = true;');
  await write(registry, { version: 3, apps: [{ id: 'former', root: 'former', kind: 'react' }] });
  const changes = await snapshot();
  const plan = await preview();
  expect(plan.conflicts.join()).toMatch(/apps\/missing.*former.*Duplicate ID app-one/);
  expect(plan.changedFiles).toEqual([]);
  await expect(apply(plan.revision)).rejects.toThrow(/conflict/);
  expect(await changes()).toEqual([]);
});

it('refuses unsafe or incomplete metadata, symbolic links and legacy registries', async () => {
  const { path, write, preview, snapshot } = await fixture();
  await write('web/srijika.config.json');
  for (const [file, value] of [
    ['package.json', '{'],
    ['Cargo.toml', '[workspace'],
    ['package.json', { workspaces: ['../outside'] }],
    ['package.json', { workspaces: ['/root'] }],
    ['package.json', { workspaces: ['apps/**/test/**'] }],
    ['package.json', { workspaces: Array<string>(129).fill('apps/*') }],
    ['pnpm-workspace.yaml', 'patterns: &p [packages/*]\npackages: *p'],
    ['pnpm-workspace.yaml', 'packages: ' + '['.repeat(40) + ']'.repeat(40)],
    ['pnpm-workspace.yaml', ' '.repeat(65537)],
    ['Cargo.toml', '[workspace]\nmembers=["../sibling"]'],
    [
      registry,
      {
        version: 1,
        packageManager: 'pnpm',
        projects: [{ id: 'web', root: 'web', framework: 'vite', testPort: 4174 }],
      },
    ],
    [
      registry,
      {
        version: 2,
        packageManager: 'pnpm',
        apps: [{ id: 'api', root: 'apps/api', kind: 'api', host: 'localhost', mount: '/api' }],
      },
    ],
  ] as const) {
    await write(file, value);
    const changes = await snapshot();
    await expect(preview(), file).rejects.toThrow();
    expect(await changes()).toEqual([]);
    await rm(path(file));
  }
  await symlink(path('web'), path('linked'), 'junction');
  await expect(preview()).rejects.toThrow(/symbolic link/);
});
