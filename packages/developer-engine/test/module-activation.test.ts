import { appendFile, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';
import { initializeBackend, openSqliteDatabase } from '../src/backend/database.js';
import {
  planBackendMigration,
  readMigrations,
  runBackendMigrations,
} from '../src/backend/migrations.js';
import {
  applyModuleActivation,
  planModuleActivation,
} from '../src/backend/modules/activation/index.js';
import { applyModules, planModules } from '../src/backend/modules/index.js';
import { state } from '../src/backend/modules/planner.js';
import type { RuntimeBindings } from '../src/backend/runtime-bindings.js';
import { SrijikaProjectFileSystem } from '../src/project-filesystem.js';
import { createServiceWorkspace } from '../src/backend/workspace.js';

const roots: string[] = [];
const registry = 'src/shared/modules/index.ts';
const lock = 'srijika.modules.json';
async function temp() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'sj-activation-')));
  roots.push(root);
  return root;
}
afterEach(async () => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function add(root: string, name: string, options = {}) {
  const preview = await planModules(root, name, options);
  return applyModules(root, name, preview.planId, options);
}

async function project() {
  const root = await temp();
  await initializeBackend(root, 'sqlite');
  await add(root, 'settings');
  return root;
}

async function request(root: string, revision: string) {
  const url = pathToFileURL(join(root, registry));
  url.searchParams.set('revision', revision);
  const { modules } = (await import(url.href)) as Required<Pick<RuntimeBindings, 'modules'>>;
  const db = await openSqliteDatabase(root);
  try {
    const send = (path: string) =>
      modules(new Request('http://localhost/api/_modules/' + path), db, {
        afterCommit: vi.fn(),
        afterRollback: vi.fn(),
      });
    expect((await send('auth/me')).status).toBe(401);
    return await send('settings/public');
  } finally {
    await db.close();
  }
}

it('detaches just the selected routes across installs and restores the existing SQLite records', async () => {
  const root = await project();
  const handler = join(root, 'src/shared/modules/settings/index.ts');
  await appendFile(handler, '// Local handler extension\n');
  const local = await readFile(handler, 'utf8');
  await planBackendMigration(root);
  await runBackendMigrations(root, 'apply');
  const history = await readMigrations(root);
  const db = await openSqliteDatabase(root);
  try {
    await db.query('INSERT INTO srijika_data_settings(name, value) VALUES ($1, $2)', [
      'name',
      'Juniper',
    ]);
  } finally {
    await db.close();
  }
  const original = await readFile(join(root, registry), 'utf8');
  const plan = await planModuleActivation(root, 'settings', 'disable');
  expect(plan).toMatchObject({ action: 'disable', enabled: false, changed: true });
  expect(plan.files.map((file) => file.path)).toEqual([registry, lock]);
  expect(JSON.stringify(plan)).not.toContain('Local handler');
  expect(await readFile(join(root, registry), 'utf8')).toBe(original);
  expect(await (await request(root, 'before')).json()).toMatchObject({ data: { name: 'Juniper' } });
  await applyModuleActivation(root, 'settings', 'disable', plan.planId);
  expect((await request(root, 'disabled')).status).toBe(404);
  expect(state(await readFile(join(root, lock), 'utf8'))).toMatchObject({
    version: 2,
    disabled: ['settings'],
  });
  const again = await planModuleActivation(root, 'settings', 'disable');
  expect(again.changed).toBe(false);
  await applyModuleActivation(root, 'settings', 'disable', again.planId);
  await add(root, 'settings');
  await add(root, 'billing');
  expect((await request(root, 'after-add')).status).toBe(404);
  const restore = await planModuleActivation(root, 'settings', 'enable');
  await applyModuleActivation(root, 'settings', 'enable', restore.planId);
  expect(await (await request(root, 'enabled')).json()).toMatchObject({
    data: { name: 'Juniper' },
  });
  expect(await readFile(handler, 'utf8')).toBe(local);
  expect(await readMigrations(root)).toEqual(history);
  expect(state(await readFile(join(root, lock), 'utf8')).disabled).toBeUndefined();
}, 30000);

it('requires an explicit API and preserves the dashboard page, resources and custom server', async () => {
  const root = join(await temp(), 'workspace');
  await createServiceWorkspace(root, 'sqlite', ['dashboard']);
  const app = { app: 'api' };
  await add(root, 'settings', { ...app, ui: 'dashboard' });
  const page = join(root, 'apps/dashboard/app/modules/settings/page.tsx');
  const server = join(root, 'apps/api/srijika.server.ts');
  const resource = join(root, 'apps/api/src/features/settings/settings.resource.ts');
  const read = () => Promise.all([page, server, resource].map((path) => readFile(path, 'utf8')));
  await appendFile(page, '// Keep this change\n');
  const before = await read();
  await expect(planModuleActivation(root, 'settings', 'disable')).rejects.toThrow(/--app/);
  const plan = await planModuleActivation(root, 'settings', 'disable', app);
  expect(plan.files.map((file) => file.path)).toEqual(['apps/api/' + registry, 'apps/api/' + lock]);
  await applyModuleActivation(root, 'settings', 'disable', plan.planId, app);
  expect(await read()).toEqual(before);
}, 30000);

it('binds plans to the root, action, lock, server and current managed sources', async () => {
  const root = await project();
  const other = await project();
  const plan = await planModuleActivation(root, 'settings', 'disable');
  const apply = (path = root) => applyModuleActivation(path, 'settings', 'disable', plan.planId);
  await expect(apply(other)).rejects.toThrow(/stale/i);
  await expect(applyModuleActivation(root, 'settings', 'enable', plan.planId)).rejects.toThrow(
    /stale/i,
  );
  for (const path of [lock, 'srijika.server.ts', 'src/shared/modules/settings/schema.ts']) {
    const source = await readFile(join(root, path), 'utf8');
    await appendFile(join(root, path), '\n');
    await expect(apply()).rejects.toThrow(/stale/i);
    await writeFile(join(root, path), source);
  }
  await apply();
  await expect(apply()).rejects.toThrow(/stale/i);
});

it('blocks malformed lifecycle lists and tampered module identity state', () => {
  const base = { version: 2, modules: { auth: 2, roles: 2, settings: 1 }, files: {} };
  for (const item of [
    { disabled: null },
    { disabled: ['auth'] },
    { disabled: ['roles'] },
    { disabled: ['settings', 'settings'] },
    { disabled: ['inventory'] },
    { disabled: ['settings'], ejected: ['settings'] },
    { ejected: ['inventory'] },
    { ejected: [false] },
    { retained: ['settings'] },
    { retained: ['inventory', 'inventory'] },
    { retained: ['invented'] },
    { target: 'rust', disabled: ['settings'] },
  ])
    expect(() => state(JSON.stringify({ ...base, ...item }))).toThrow(/srijika.modules.json/);
});

it('refuses active consumers, identity changes, ejected source and missing prerequisites', async () => {
  const root = await project();
  await add(root, 'audit');
  const path = join(root, lock);
  const installed = state(await readFile(path, 'utf8'));
  await expect(planModuleActivation(root, 'roles', 'disable')).rejects.toThrow(/settings|audit/);
  await expect(planModuleActivation(root, 'auth', 'disable')).rejects.toThrow(/roles/);
  await expect(planModuleActivation(root, 'audit', 'disable')).rejects.toThrow(/audit/);
  await expect(planModuleActivation(root, 'inventory', 'disable')).rejects.toThrow(/installed/);
  await writeFile(path, JSON.stringify({ ...installed, version: 2, ejected: ['settings'] }));
  await expect(planModuleActivation(root, 'settings', 'disable')).rejects.toThrow(/ejected/i);
  delete installed.modules['roles'];
  await writeFile(path, JSON.stringify(installed));
  await expect(planModuleActivation(root, 'settings', 'enable')).rejects.toThrow(/dependency/);
  await expect(planModules(root, 'billing')).rejects.toThrow(/dependency/);
});

it('refuses native module targets', async () => {
  const root = await temp();
  await initializeBackend(root, 'sqlite');
  await writeFile(
    join(root, 'srijika.backend.json'),
    JSON.stringify({
      version: 1,
      target: 'go',
      mode: 'managed',
      adapter: 'starter',
      database: 'sqlite',
      auth: 'builtin',
      apps: ['admin'],
    }),
  );
  await expect(planModuleActivation(root, 'settings', 'disable')).rejects.toThrow(/TypeScript/);
});

it('refuses missing sources and edited dispatchers without overwriting existing work', async () => {
  const root = await project();
  const original = await readFile(join(root, lock), 'utf8');
  for (const name of ['index.ts', 'dispatch.ts', 'request.ts']) {
    const path = join(root, 'src/shared/modules', name);
    const source = await readFile(path, 'utf8');
    const preview = await planModuleActivation(root, 'settings', 'disable');
    await appendFile(path, '// Keep this change\n');
    await expect(
      applyModuleActivation(root, 'settings', 'disable', preview.planId),
    ).rejects.toThrow(/dispatcher/);
    await expect(planModuleActivation(root, 'settings', 'disable')).rejects.toThrow(/dispatcher/);
    expect(await readFile(path, 'utf8')).toContain('Keep this change');
    await writeFile(path, source);
  }
  await rm(join(root, 'src/shared/modules/roles/policy.ts'));
  await expect(planModuleActivation(root, 'settings', 'disable')).rejects.toThrow(/missing/i);
  expect(await readFile(join(root, lock), 'utf8')).toBe(original);
});

it('rolls back the registry when the lock write fails', async () => {
  const root = await project();
  const snapshot = () =>
    Promise.all([registry, lock].map((path) => readFile(join(root, path), 'utf8')));
  const original = await snapshot();
  const plan = await planModuleActivation(root, 'settings', 'disable');
  const fs = await SrijikaProjectFileSystem.open(root);
  const read = fs.readBytes.bind(fs);
  vi.spyOn(SrijikaProjectFileSystem.prototype, 'readBytes').mockImplementation(
    async (path, size) => {
      if (path.includes(lock + '.') && path.endsWith('.bak')) throw new Error('Lock read failed.');
      return read(path, size);
    },
  );
  await expect(applyModuleActivation(root, 'settings', 'disable', plan.planId)).rejects.toThrow(
    /Lock read failed/,
  );
  expect(await snapshot()).toEqual(original);
});

it('refuses to re-register a disabled route when the lock and registry disagree', async () => {
  const root = await project();
  const plan = await planModuleActivation(root, 'settings', 'disable');
  await applyModuleActivation(root, 'settings', 'disable', plan.planId);
  const path = join(root, lock);
  const installed = state(await readFile(path, 'utf8'));
  delete installed.disabled;
  await writeFile(path, JSON.stringify(installed));
  await expect(planModules(root, 'billing')).rejects.toThrow(/stale module registry/i);
});
