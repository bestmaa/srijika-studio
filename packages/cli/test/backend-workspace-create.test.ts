import { mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { checkServiceWorkspace, workspaceProfiles } from '@srijika/developer-engine';
import { runSrijikaCli } from '../src/cli.js';

let root: string;
const name = 'srijika.backend.json';
const create = (path: string, ...args: string[]) =>
  runSrijikaCli(['backend', 'workspace', 'create', path, ...args]);
const exists = (file: string) => readFile(file, 'utf8');
const config = async (path: string): Promise<unknown> => JSON.parse(await exists(join(path, name)));

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'workspace-choices-')));
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

it('keeps the original noninteractive Hono command and supports a separate admin', async () => {
  const path = join(root, 'original');
  const previous = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
  Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true });
  try {
    expect(await create(path)).toBe(0);
  } finally {
    if (previous) Object.defineProperty(process.stdin, 'isTTY', previous);
    else Reflect.deleteProperty(process.stdin, 'isTTY');
  }
  expect(await config(path)).toEqual({
    version: 1,
    target: 'typescript',
    mode: 'managed',
    adapter: 'starter',
    auth: 'custom',
    apps: [],
    database: 'pglite',
  });
  expect(await exists(join(path, 'apps/api/package.json'))).toContain('srijika backend serve .');
  const separate = join(root, 'admin');
  expect(await create(separate, '--apps', 'admin,storefront', '--database', 'sqlite')).toBe(0);
  expect(await config(separate)).toMatchObject({
    apps: ['admin', 'storefront'],
    auth: 'builtin',
    database: 'sqlite',
  });
  expect(await exists(join(separate, 'apps/admin/lib/mode.js'))).toContain('true');
}, 30000);

it('lists only supported choices', async () => {
  expect(await runSrijikaCli(['backend', 'workspace', 'options', '--json'])).toBe(0);
  const raw = String(vi.mocked(console.log).mock.lastCall?.[0]);
  expect(JSON.parse(raw)).toEqual(workspaceProfiles);
  expect(workspaceProfiles.filter((p) => p.target !== 'python')).toHaveLength(21);
  expect(workspaceProfiles.filter((p) => p.target === 'python')).toHaveLength(13);
});

it.each(workspaceProfiles)(
  'creates $target $mode with $adapter offline',
  async (p) => {
    const dir = join(root, 'demo');
    expect(
      await create(dir, '--target', p.target, '--mode', p.mode, '--adapter', p.adapter, '--json'),
    ).toBe(0);
    expect(await config(dir)).toMatchObject({
      target: p.target,
      mode: p.mode,
      adapter: p.adapter,
      apps: [],
      database: p.database[0],
      auth: p.auth[0],
    });
    expect((await checkServiceWorkspace(dir)).diagnostics).toEqual([]);
    const api = join(dir, 'apps/api');
    const top = await readdir(api);
    expect(top).not.toContain('node_modules');
    expect(await readdir(join(dir, 'apps'))).toEqual(['api']);
    if (p.mode === 'architecture-only') {
      if (p.target === 'typescript') {
        await writeFile(
          join(api, 'server.ts'),
          "import { total } from './src/features/orders/public.js';\nconsole.log(total([1]));",
        );
        expect((await checkServiceWorkspace(dir)).diagnostics).toEqual([]);
      }
      expect(top).not.toContain('srijika.database.json');
      expect(top).not.toContain('.srijika');
      expect(await readdir(dir)).not.toContain('packages');
      await expect(
        runSrijikaCli(['backend', 'workspace', 'add', dir, '--app', 'storefront']),
      ).rejects.toThrow(/HTTP/);
      return;
    }
    const contract = await exists(join(dir, 'packages/api-client/openapi.json'));
    expect(contract).toContain('/api/orders');
    if (p.target !== 'typescript') {
      expect(top).not.toContain('srijika.server.ts');
      expect(await exists(join(api, 'package.json'))).not.toContain('@srijika/cli');
      const generator = p.target === 'python' ? 'python' : p.target + '-postgres';
      expect(
        await exists(join(api, '.srijika/generated/backend', generator, 'manifest.json')),
      ).toContain(generator);
    } else {
      expect(
        await runSrijikaCli([
          'backend',
          'check',
          api,
          '--architecture-only',
          '--target',
          'typescript',
        ]),
      ).toBe(0);
      expect((await readdir(join(api, 'src'))).includes('host')).toBe(p.adapter === 'custom');
      expect(top.includes('direct.ts')).toBe(p.adapter === 'none');
      const pkg = await exists(join(api, 'package.json'));
      expect(pkg.includes('srijika backend serve')).toBe(p.adapter === 'starter');
    }
    if (p.mode === 'hybrid') {
      if (p.target === 'python')
        expect(await exists(join(api, 'srijika.bindings.json'))).toContain('orders.cancel');
      else expect(await exists(join(api, 'srijika.bindings.json'))).toContain('/api/tickets/:id');
      expect(contract).toContain(p.target === 'typescript' ? 'annotate' : 'cancel');
    }
  },
  30000,
);

it('replays a complete selection byte for byte without copying local edits', async () => {
  const first = join(root, 'left'),
    second = join(root, 'right');
  await create(
    first,
    '--mode',
    'hybrid',
    '--adapter',
    'custom',
    '--apps',
    'admin',
    '--database',
    'sqlite',
  );
  await writeFile(join(first, '.env'), 'ignored');
  await create(second, '--config', join(first, name));
  const all = await readdir(second, { recursive: true, withFileTypes: true });
  for (const item of all.filter((i) => i.isFile())) {
    const file = join(item.parentPath, item.name);
    expect(await exists(file)).toBe(await exists(first + file.slice(second.length)));
  }
  expect(await readdir(second)).not.toContain('.env');
}, 30000);

it('rejects conflicts before writing and leaves existing projects intact', async () => {
  const path = join(root, 'untouched');
  for (const args of [
    ['--target', 'go', '--database', 'pglite'],
    ['--target', 'rust', '--database', 'pglite'],
    ['--mode', 'architecture-only', '--database', 'sqlite'],
    ['--adapter', 'none', '--apps', 'admin'],
    ['--target', 'rust', '--adapter', 'custom', '--apps', 'shop'],
    ['--target', 'go', '--apps', 'admin', '--auth', 'custom'],
    ['--mode', 'architecture-only', '--auth', 'builtin'],
    ['--mode', 'architecture-only', '--adapter', 'starter'],
    ['--database', 'none'],
    ['--apps', 'api'],
    ['--target', 'unknown'],
    ['--target', 'go', '--adapter', 'asgi'],
    ['--auth', 'builtin'],
    ['--apps', 'shop,shop'],
    ['--apps', '../shop'],
    ['--adapter', 'express'],
    ['--config', 'a', '--interactive'],
    ['--interactive', '--target', 'go'],
    ['--target', 'rust', '--target=go'],
    ['--config', 'file', '--auth', 'custom'],
  ])
    await expect(create(path, ...args)).rejects.toThrow();
  expect(await readdir(root)).toEqual([]);
  await expect(
    runSrijikaCli(['backend', 'workspace', '--target', 'go', 'create', path, '--target', 'rust']),
  ).rejects.toThrow(/Duplicate/);
  expect(await readdir(root)).toEqual([]);
  const file = join(root, name);
  for (const value of [
    {},
    null,
    { version: 2 },
    {
      version: 1,
      target: 'go',
      adapter: 'starter',
      mode: 'managed',
      auth: 'custom',
      database: 'postgres',
      apps: [],
      password: 'no',
    },
  ]) {
    await writeFile(file, JSON.stringify(value));
    await expect(create(path, '--config', file)).rejects.toThrow();
  }
  await writeFile(path, 'keep');
  await expect(create(path, '--target', 'go')).rejects.toThrow(/already exists/);
  expect(await exists(path)).toBe('keep');
  expect((await readdir(root)).sort()).toEqual([name, 'untouched']);
});

it('replays added dashboards and keeps the saved selection intact on conflicts', async () => {
  const first = join(root, 'single');
  const replay = join(root, 'again');
  await create(first, '--database', 'sqlite');
  const add = () => runSrijikaCli(['backend', 'workspace', 'add', first, '--app', 'seller']);
  expect(await add()).toBe(0);
  const saved = await config(first);
  expect(saved).toMatchObject({ apps: ['seller'] });
  await expect(add()).rejects.toThrow();
  expect(await config(first)).toEqual(saved);
  expect(await create(replay, '--config', join(first, name))).toBe(0);
  expect(await exists(join(first, 'srijika.workspace.json'))).toBe(
    await exists(join(replay, 'srijika.workspace.json')),
  );
}, 30000);

it('rejects reserved dashboard names on create, replay and add before changing files', async () => {
  const project = join(root, 'shop');
  const dest = join(root, 'other');
  const file = join(root, name);
  await create(project, '--database', 'sqlite', '--apps', 'next-desk,com10');
  const initial = await exists(join(project, name));
  const recipe = JSON.parse(initial) as Record<string, unknown>;
  const apps = await readdir(join(project, 'apps'));
  for (const id of [
    'next',
    'react',
    'react-dom',
    'constructor',
    'con',
    'prn',
    'aux',
    'nul',
    'com0',
    'com1',
    'lpt9',
  ]) {
    await expect(create(dest, '--database', 'sqlite', '--apps', id)).rejects.toThrow(
      /Reserved dashboard/,
    );
    await writeFile(file, JSON.stringify({ ...recipe, apps: [id] }));
    await expect(create(dest, '--config', file)).rejects.toThrow(/Reserved dashboard/);
    await expect(
      runSrijikaCli(['backend', 'workspace', 'add', project, '--app', id]),
    ).rejects.toThrow(/Reserved dashboard/);
  }
  expect((await readdir(root)).sort()).toEqual(['shop', name]);
  expect(await readdir(join(project, 'apps'))).toEqual(apps);
  expect(await exists(join(project, name))).toBe(initial);
  expect((await checkServiceWorkspace(project)).diagnostics).toEqual([]);
}, 30000);

it('refuses to turn an existing frontend dependency into an app reference', async () => {
  const project = join(root, 'shop');
  await create(project, '--database', 'sqlite', '--apps', 'storefront');
  const file = join(project, 'apps/storefront/package.json');
  const pkg = JSON.parse(await exists(file)) as { dependencies: Record<string, string> };
  pkg.dependencies['inventory'] = '1.0.0';
  await writeFile(file, JSON.stringify(pkg));
  const saved = await exists(join(project, name));
  const workspace = await exists(join(project, 'srijika.workspace.json'));
  await expect(
    runSrijikaCli(['backend', 'workspace', 'add', project, '--app', 'inventory']),
  ).rejects.toThrow(/dependency of storefront/);
  expect(await exists(join(project, name))).toBe(saved);
  expect(await exists(join(project, 'srijika.workspace.json'))).toBe(workspace);
  expect(await readdir(join(project, 'apps'))).not.toContain('inventory');
  expect((await checkServiceWorkspace(project)).diagnostics).toEqual([]);
  await rm(join(project, name));
  await expect(
    runSrijikaCli(['backend', 'workspace', 'add', project, '--app', 'react']),
  ).rejects.toThrow(/Reserved dashboard/);
  expect(await runSrijikaCli(['backend', 'workspace', 'add', project, '--app', 'support'])).toBe(0);
  expect((await checkServiceWorkspace(project)).diagnostics).toEqual([]);
}, 30000);
