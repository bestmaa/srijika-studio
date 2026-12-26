import { appendFile, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, expect, it, vi } from 'vitest';
import { initializeBackend, openSqliteDatabase } from '../src/backend/database.js';
import {
  readMigrations,
  planBackendMigration,
  runBackendMigrations,
} from '../src/backend/migrations.js';
import { applyModules, planModules } from '../src/backend/modules/index.js';
import {
  applyModuleActivation,
  planModuleActivation,
} from '../src/backend/modules/activation/index.js';
import { inspectInstalledModules } from '../src/backend/modules/lifecycle/inspection.js';
import {
  applyModuleDeparture,
  inspectModuleImpact,
  planModuleDeparture,
} from '../src/backend/modules/lifecycle/departure.js';
import { createServiceWorkspace } from '../src/backend/workspace.js';
import { SrijikaProjectFileSystem } from '../src/project-filesystem.js';

const lock = 'srijika.modules.json';
const registry = 'src/shared/modules/index.ts';
const handler = 'src/shared/modules/settings/index.ts';
const resource = 'src/features/settings/settings.resource.ts';
const roots: string[] = [];
async function temp() {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'sj-departure-')));
  roots.push(dir);
  return dir;
}
afterEach(async () => {
  vi.restoreAllMocks();
  for (const dir of roots.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function add(root: string, name = 'settings', options = {}) {
  const plan = await planModules(root, name, options);
  return applyModules(root, name, plan.planId, options);
}
async function project() {
  const root = await temp();
  await initializeBackend(root, 'sqlite');
  await add(root);
  return root;
}
const read = (root: string, path: string) => readFile(join(root, path), 'utf8');

it('keeps dependency impact advisory, discloses no source, and never issues approval', async () => {
  const root = await project();
  await appendFile(join(root, handler), '// sensitive change');
  const before = await read(root, lock);
  const impact = await inspectModuleImpact(root, 'roles', 'remove');
  expect(impact.consumers).toEqual(['settings']);
  expect(impact.blockers.join(' ')).toContain('settings');
  expect(impact).not.toHaveProperty('planId');
  expect(JSON.stringify(impact)).not.toContain('sensitive change');
  const result = await inspectModuleImpact(root, 'settings', 'remove');
  expect(result.shared).toContain(registry);
  expect(result.resources).toEqual([resource]);
  expect(result.localEdits).toEqual([handler]);
  expect(result.exclusive).toContainEqual({ path: handler, status: 'edited' });
  await expect(planModuleDeparture(root, 'settings', 'remove')).rejects.toThrow(/local edits/);
  await expect(planModuleDeparture(root, 'auth', 'eject')).rejects.toThrow(/Identity/);
  expect(await read(root, lock)).toBe(before);
  expect(await read(root, handler)).toContain('sensitive change');
});

it('removes routes, preserves SQLite data and history, and supports a reviewed reinstall', async () => {
  const root = await project();
  await planBackendMigration(root);
  await runBackendMigrations(root, 'apply');
  const history = await readMigrations(root);
  const declaration = await read(root, resource);
  const db = await openSqliteDatabase(root);
  try {
    await db.query('INSERT INTO srijika_data_settings(name, value) VALUES ($1, $2)', [
      'name',
      'Juniper',
    ]);
  } finally {
    await db.close();
  }
  const before = await read(root, registry);
  const preview = await planModuleDeparture(root, 'settings', 'remove');
  expect(preview.files).toContainEqual({ path: handler, status: 'remove' });
  await applyModuleDeparture(root, 'settings', 'remove', preview.planId);
  expect(await read(root, registry)).not.toContain('./settings/');
  await expect(read(root, handler)).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(applyModuleDeparture(root, 'settings', 'remove', preview.planId)).rejects.toThrow(
    /not installed/,
  );
  expect((await inspectInstalledModules(root)).retained).toEqual(['settings']);
  await add(root, 'inventory');
  expect(await read(root, resource)).toBe(declaration);
  const plan = await add(root);
  expect(plan.files.find((f) => f.path === resource)?.status).toBe('unchanged');
  expect((await inspectInstalledModules(root)).retained).toEqual([]);
  expect(await read(root, registry)).toContain('./settings/');
  expect(before).toContain('./settings/');
  expect(await readMigrations(root)).toEqual(history);
  const after = await openSqliteDatabase(root);
  try {
    const result = await after.query('SELECT value FROM srijika_data_settings WHERE name=$1', [
      'name',
    ]);
    expect(result.rows).toEqual([{ value: 'Juniper' }]);
  } finally {
    await after.close();
  }
}, 30000);

it('leaves ejected custom source and provenance intact across subsequent installs', async () => {
  const root = await project();
  const original = await read(root, registry);
  const before = await planModuleDeparture(root, 'settings', 'eject');
  await appendFile(join(root, handler), '// project change');
  await expect(applyModuleDeparture(root, 'settings', 'eject', before.planId)).rejects.toThrow(
    /stale/i,
  );
  const plan = await planModuleDeparture(root, 'settings', 'eject');
  expect(plan.files).toEqual([{ path: lock, status: 'update' }]);
  await applyModuleDeparture(root, 'settings', 'eject', plan.planId);
  expect(await read(root, registry)).toBe(original);
  await expect(planModuleDeparture(root, 'settings', 'eject')).rejects.toThrow(/already/);
  await expect(planModules(root, 'settings')).rejects.toThrow(/ejected/);
  await expect(planModuleActivation(root, 'settings', 'disable')).rejects.toThrow(/ejected/i);
  const addition = await add(root, 'inventory');
  expect(addition.files.some((f) => f.path === handler || f.path === resource)).toBe(false);
  expect(await read(root, handler)).toContain('project change');
  expect(await read(root, registry)).toContain('./settings/');
  const result = await inspectInstalledModules(root);
  expect(result.modules).toContainEqual(
    expect.objectContaining({ name: 'settings', version: 1, ejected: true, enabled: true }),
  );
  expect(result.modules.find((m) => m.name === 'roles')?.consumers).toContain('settings');
});

it('checks local consumers and invalidates previews after workspace or host changes', async () => {
  const root = await project();
  const plan = await planModuleDeparture(root, 'settings', 'remove');
  const path = join(root, 'consumer.ts');
  for (const code of [
    "import './src/shared/modules/settings/index.ts';",
    "export {foo} from '@/modules/settings';",
    "const pkg=require('./src/shared/modules/settings');",
    'await import(dynamicPath);',
    'require.resolve(getPath());',
    "type Local = import('./src/shared/modules/settings/schema').Key",
  ]) {
    await writeFile(path, code);
    await expect(planModuleDeparture(root, 'settings', 'remove')).rejects.toThrow(/consumer.ts/);
  }
  const config = join(root, 'tsconfig.json');
  await writeFile(
    config,
    JSON.stringify({
      compilerOptions: {
        baseUrl: './src/shared/modules',
        paths: { '@table': ['settings/index.ts'] },
      },
    }),
  );
  await writeFile(path, "export * from '@table';");
  await expect(planModuleDeparture(root, 'settings', 'remove')).rejects.toThrow(/consumer.ts/);
  for (const compilerOptions of [
    { baseUrl: join(root, 'src/shared/modules'), paths: { '@table': ['settings/index.ts'] } },
    { paths: { '@table': [join(root, handler)] } },
    { baseUrl: 'C:/workspace/src/shared/modules' },
  ]) {
    await writeFile(config, JSON.stringify({ compilerOptions }));
    await expect(planModuleDeparture(root, 'settings', 'remove')).rejects.toThrow(
      /absolute module mappings/,
    );
  }
  await writeFile(config, '{}');
  await writeFile(path, 'export const count=Promise.resolve(1);');
  await expect(applyModuleDeparture(root, 'settings', 'remove', plan.planId)).rejects.toThrow(
    /stale/i,
  );
  await appendFile(join(root, 'srijika.server.ts'), '// custom server');
  await expect(planModuleDeparture(root, 'settings', 'remove')).rejects.toThrow(/server/);
  await expect(planModuleDeparture(root, 'settings', 'eject')).rejects.toThrow(/server/);
}, 30000);

it('reviews all tracked pages and leaves customized pages untouched', async () => {
  const root = join(await temp(), 'workspace');
  await createServiceWorkspace(root, 'sqlite', ['admin', 'dashboard']);
  const options = { app: 'api' };
  await add(root, 'settings', { ...options, ui: 'dashboard' });
  const page = 'apps/dashboard/app/modules/settings/page.tsx';
  const original = await read(root, page);
  await appendFile(join(root, page), '// local');
  await expect(planModuleDeparture(root, 'settings', 'remove', options)).rejects.toThrow(
    /local edits/,
  );
  await writeFile(join(root, page), original);
  const plan = await planModuleDeparture(root, 'settings', 'remove', options);
  expect(plan.files).toContainEqual({ path: page, status: 'remove' });
  await applyModuleDeparture(root, 'settings', 'remove', plan.planId, options);
  await expect(read(root, page)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await read(root, 'apps/api/' + resource)).toContain('settings');
}, 30000);

it('removes a disabled route without rewriting the registry', async () => {
  const root = await project();
  const disable = await planModuleActivation(root, 'settings', 'disable');
  await applyModuleActivation(root, 'settings', 'disable', disable.planId);
  await expect(planModuleDeparture(root, 'settings', 'eject')).rejects.toThrow(/enable/i);
  const remove = await planModuleDeparture(root, 'settings', 'remove');
  expect(remove.files.some((f) => f.path === registry)).toBe(false);
  await applyModuleDeparture(root, 'settings', 'remove', remove.planId);
  expect((await inspectInstalledModules(root)).retained).toEqual(['settings']);
});

it('rolls back deletions and the registry if committing the lock fails', async () => {
  const root = await project();
  const status = await inspectInstalledModules(root);
  const before = await read(root, lock);
  const plan = await planModuleDeparture(root, 'settings', 'remove');
  const fs = await SrijikaProjectFileSystem.open(root);
  const readBytes = fs.readBytes.bind(fs);
  vi.spyOn(SrijikaProjectFileSystem.prototype, 'readBytes').mockImplementation(
    async (path, size) => {
      if (path.includes(lock + '.') && path.endsWith('.bak')) throw new Error('injected failure');
      return readBytes(path, size);
    },
  );
  await expect(applyModuleDeparture(root, 'settings', 'remove', plan.planId)).rejects.toThrow(
    /injected failure/,
  );
  expect(await read(root, lock)).toBe(before);
  expect(await inspectInstalledModules(root)).toEqual(status);
  expect((await readdir(root, { recursive: true })).some((f) => f.endsWith('.bak'))).toBe(false);
});

it('preserves a concurrent replacement and the original backup on incomplete rollback', async () => {
  const root = await project();
  const original = await read(root, handler);
  const plan = await planModuleDeparture(root, 'settings', 'remove');
  const fs = await SrijikaProjectFileSystem.open(root);
  const readBytes = fs.readBytes.bind(fs);
  vi.spyOn(SrijikaProjectFileSystem.prototype, 'readBytes').mockImplementation(
    async (path, size) => {
      if (path.includes(lock + '.') && path.endsWith('.bak')) {
        await writeFile(join(root, handler), '// concurrent replacement', { flag: 'wx' });
        throw new Error('injected failure');
      }
      return readBytes(path, size);
    },
  );
  await expect(applyModuleDeparture(root, 'settings', 'remove', plan.planId)).rejects.toThrow(
    /incomplete module rollback/i,
  );
  expect(await read(root, handler)).toBe('// concurrent replacement');
  const backup = (await readdir(join(root, 'src/shared/modules/settings'))).find(
    (f) => f.startsWith('index.ts.') && f.endsWith('.bak'),
  );
  expect(backup).toBeDefined();
  expect(await read(root, 'src/shared/modules/settings/' + backup)).toBe(original);
});
