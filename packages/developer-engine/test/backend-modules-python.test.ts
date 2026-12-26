import { appendFile, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { inspectBackendArchitecture } from '../src/backend/architecture-only.js';
import { planBackendMigration, readMigrations } from '../src/backend/migrations.js';
import { catalog } from '../src/backend/modules/catalog.js';
import { applyModules, moduleSupport, planModules } from '../src/backend/modules/index.js';
import {
  applyModuleDeparture,
  inspectModuleImpact,
  planModuleDeparture,
} from '../src/backend/modules/lifecycle/departure.js';
import { planInstall } from '../src/backend/modules/planner.js';
import { reviewBundledUpgrade } from '../src/backend/modules/upgrade.js';
import { writeModuleUpgrade } from '../src/backend/modules/recovery.js';
import { identityTables } from '../src/backend/workspace-starter.js';
import { project } from './python-modules.js';

const snapshot = async (root: string) => (await readdir(root, { recursive: true })).sort();

for (const { name, version, targets } of moduleSupport()) {
  const support = targets.python;
  if (support.kind === 'unsupported') {
    it('rejects unsupported Python ' + name + ' without writing files', async () => {
      const root = await project();
      const before = await snapshot(root);
      await expect(planModules(root, name)).rejects.toThrow('Unsupported python module: ' + name);
      expect(await snapshot(root)).toEqual(before);
    });
    continue;
  }
  it(
    'previews, installs, repeats and upgrades Python ' + name,
    async () => {
      const root = await project(support.requires.length > 1);
      const before = await snapshot(root);
      const plan = await planModules(root, name);
      expect(await snapshot(root)).toEqual(before);
      expect(plan.target).toBe('python');
      expect(plan.migration.directory).toBe(root);
      expect(plan.migration.command).toContain('--target python');
      expect(
        plan.files.some((f) => f.path.endsWith('.ts') && !f.path.endsWith('.resource.ts')),
      ).toBe(false);
      const generated = plan.files.filter((f) => f.path.endsWith('.py'));
      const builtin = support.kind === 'builtin';
      if (builtin) expect(generated).toEqual([]);
      else
        expect(
          generated.some((f) => f.path.endsWith('/' + name.replaceAll('-', '_') + '/__init__.py')),
        ).toBe(true);
      const imports = generated.map((f) => f.source).join('\n');
      if (name !== 'notifications') expect(imports).not.toContain('shared.delivery');
      if (name !== 'file-upload') expect(imports).not.toContain('shared.blobs');
      if (name !== 'settings') expect(imports).not.toContain('shared.cache');
      if (name !== 'notifications') expect(imports).not.toContain('shared.pending');
      await applyModules(root, name, plan.planId);
      const migration = await planBackendMigration(root, { target: 'python' });
      expect(migration.sql).toEqual(plan.migration.script);
      const report = await inspectBackendArchitecture(root, 'python');
      expect(report.diagnostics).toEqual([]);
      const again = await planModules(root, name);
      expect(again.files.every((f) => f.status === 'unchanged')).toBe(true);
      await applyModules(root, name, again.planId);
      const local = generated.find((f) => f.path.endsWith('/__init__.py'))?.path;
      if (local) await appendFile(join(root, local), '# Local extension\n');
      const next = catalog.map((m) => {
        if (m.name !== name) return m;
        const [table] = Object.keys(m.resources);
        const resources = builtin
          ? m.resources
          : {
              ...m.resources,
              [table!]: {
                ...m.resources[table!],
                revision: { type: 'integer' as const, required: false },
              },
            };
        return { ...m, resources, version: version + 1 };
      });
      await expect(planInstall(root, name, {}, next)).rejects.toThrow(/module upgrade/);
      const reviewed = await reviewBundledUpgrade(root, name, {}, next);
      const update = reviewed.plan;
      expect(update.blockers).toEqual([]);
      expect(update.planId).toBeTruthy();
      expect(update.versions[name]).toBe(version + 1);
      if (!builtin) expect(update.migration!.script).toContain('revision');
      await writeModuleUpgrade(reviewed.fs, reviewed.files, { api: reviewed.api });
      if (local) expect(await readFile(join(root, local), 'utf8')).toContain('# Local extension');
      expect(
        (await planInstall(root, name, {}, next)).files.every((f) => f.status === 'unchanged'),
      ).toBe(true);
    },
    60000,
  );
}

it('reuses complete identity tables, refuses partial tables and never changes the host', async () => {
  const existing = await project(false, 'all');
  const plan = await planModules(existing, 'auth');
  expect(plan.files.map((f) => f.path)).toEqual(['srijika.modules.json']);
  const original = await readFile(join(existing, 'src/main.py'), 'utf8');
  await applyModules(existing, 'auth', plan.planId);
  expect(await readFile(join(existing, 'src/main.py'), 'utf8')).toBe(original);
  for (const [file, source] of Object.entries(identityTables()))
    expect(await readFile(join(existing, file), 'utf8')).toBe(source);
  const partial = await project(false, 'partial');
  const before = await snapshot(partial);
  await expect(planModules(partial, 'auth')).rejects.toThrow(/identity table/);
  expect(await snapshot(partial)).toEqual(before);
}, 30000);

it('refuses absent, invalid or changed provider bindings before any write', async () => {
  const root = await project();
  const before = await snapshot(root);
  await expect(planModules(root, 'file-upload')).rejects.toThrow(/files binding/);
  await expect(planModules(root, 'notifications')).rejects.toThrow(/delivery binding/);
  await expect(planModules(root, 'not-selected')).rejects.toThrow();
  await expect(planModules(root, 'settings', { ui: 'admin' })).rejects.toThrow();
  expect(await snapshot(root)).toEqual(before);
  const api = await project(true);
  const path = join(api, 'src/shared/blobs.py');
  const plan = await planModules(api, 'file-upload');
  await appendFile(path, '# provider changed\n');
  await expect(applyModules(api, 'file-upload', plan.planId)).rejects.toThrow(/Stale/);
  await mkdir(join(api, 'src/shared/blobs'));
  const alias = join(api, 'src/shared/blobs/__init__.py');
  await writeFile(alias, 'def make_store(): pass\n');
  await expect(planModules(api, 'file-upload')).rejects.toThrow(/files binding/);
  const sample = await project(true);
  const provider = join(sample, 'src/shared/blobs.py');
  for (const source of [
    '# def make_store(): pass\n',
    'async def make_store(): pass\n',
    'def make_store(missing): pass\n',
  ]) {
    await writeFile(provider, source);
    await expect(planModules(sample, 'file-upload')).rejects.toThrow(/files binding/);
  }
  expect(await readdir(api)).not.toContain('srijika.modules.json');
  expect(await readdir(join(api, 'src/shared'))).not.toContain('modules');
}, 30000);

it('refuses unsupported profiles and host lookalikes without executing project code', async () => {
  const root = await project();
  const config = join(root, 'srijika.backend.json');
  const host = join(root, 'src/main.py');
  const recipe = JSON.parse(await readFile(config, 'utf8')) as Record<string, unknown>;
  const before = await snapshot(root);
  for (const invalid of [
    { auth: 'custom' },
    { mode: 'architecture-only' },
    { apps: ['admin'] },
    { database: 'pglite' },
    { extra: true },
  ]) {
    await writeFile(config, JSON.stringify({ ...recipe, ...invalid }));
    await expect(planModules(root, 'auth')).rejects.toThrow();
  }
  await writeFile(config, JSON.stringify(recipe));
  const original = await readFile(host, 'utf8');
  await writeFile(host, '"""' + original + '"""\n');
  await expect(planModules(root, 'settings')).rejects.toThrow(/with_identity/);
  await writeFile(
    host,
    original + '\nraise RuntimeError("Never import this host while planning")\n',
  );
  const custom = { ...catalog[0], name: 'custom' };
  await expect(planInstall(root, 'custom', {}, [...catalog, custom])).rejects.toThrow(
    /Unsupported python/,
  );
  expect((await planModules(root, 'settings')).bindings).toEqual({});
  expect(await snapshot(root)).toEqual(before);
}, 30000);

it('blocks a conflicting module registry upgrade and keeps edited sources intact', async () => {
  const root = await project();
  const first = await planModules(root, 'settings');
  await applyModules(root, 'settings', first.planId);
  const filename = 'src/shared/modules/__init__.py';
  await appendFile(join(root, filename), '# Kept by the application\n');
  const before = await snapshot(root);
  const plan = await planModules(root, 'inventory');
  expect(plan.files.find((f) => f.path === filename)?.status).toBe('conflict');
  await expect(applyModules(root, 'inventory', plan.planId)).rejects.toThrow(/conflicts/);
  expect(await snapshot(root)).toEqual(before);
  expect(await readFile(join(root, filename), 'utf8')).toContain('# Kept by the application');
}, 30000);

it('reviews removal, preserves providers and history, and skips ejected Python source on install', async () => {
  const root = await project(true);
  async function add(name: string) {
    const plan = await planModules(root, name);
    return applyModules(root, name, plan.planId);
  }
  await add('settings');
  await add('notifications');
  const registry = 'src/shared/modules/__init__.py';
  const manifest = 'srijika.module-providers.json';
  const providers = 'src/shared/modules/providers.py';
  const notification = 'src/shared/modules/notifications/__init__.py';
  const lock = 'srijika.modules.json';
  const read = (path: string) => readFile(join(root, path), 'utf8');
  const before = await read(lock);
  const bindings = await read(manifest);
  const preview = await planModuleDeparture(root, 'notifications', 'remove');
  expect(preview.files).toEqual(
    expect.arrayContaining([
      { path: notification, status: 'remove' },
      { path: registry, status: 'update' },
      { path: providers, status: 'update' },
    ]),
  );
  const caller = join(root, 'caller.py');
  await writeFile(caller, 'from shared.modules import providers\n');
  const blocked = await inspectModuleImpact(root, 'notifications', 'remove');
  expect(blocked.blockers.join(' ')).toContain('caller.py');
  expect(blocked).not.toHaveProperty('planId');
  await rm(caller);
  const provider = join(root, 'src/shared/delivery.py');
  await appendFile(provider, '# provider revision\n');
  await expect(
    applyModuleDeparture(root, 'notifications', 'remove', preview.planId),
  ).rejects.toThrow(/stale/i);
  expect(await read(lock)).toBe(before);
  const updated = await planModuleDeparture(root, 'notifications', 'remove');
  await planBackendMigration(root, { target: 'python' });
  await expect(
    applyModuleDeparture(root, 'notifications', 'remove', updated.planId),
  ).rejects.toThrow(/stale/i);
  const history = await readMigrations(root);
  const review = await planModuleDeparture(root, 'notifications', 'remove');
  await applyModuleDeparture(root, 'notifications', 'remove', review.planId);
  expect(await read(providers)).toContain('def cache()');
  expect(await read(providers)).not.toContain('def delivery()');
  expect(await read(registry)).not.toContain('notifications');
  expect(await read(manifest)).toBe(bindings);
  expect(await readMigrations(root)).toEqual(history);
  expect(review.resources.length).toBeGreaterThan(0);
  for (const path of review.resources) expect(await read(path)).toContain('export default');
  await expect(read(notification)).rejects.toMatchObject({ code: 'ENOENT' });

  const settings = 'src/shared/modules/settings/__init__.py';
  const local = '# project customization\n';
  await appendFile(join(root, settings), local);
  const eject = await planModuleDeparture(root, 'settings', 'eject');
  expect(eject.files).toEqual([{ path: lock, status: 'update' }]);
  await applyModuleDeparture(root, 'settings', 'eject', eject.planId);
  const cache = 'src/shared/modules/settings/_cache.py';
  const signature = 'src/shared/modules/settings/_signature.py';
  await rename(join(root, signature), join(root, 'src/shared/modules/settings/signature.py'));
  await writeFile(join(root, cache), (await read(cache)).replace('._signature', '.signature'));
  const reinstall = await add('notifications');
  expect(reinstall.files.some((file) => file.path === settings)).toBe(false);
  expect(await read(settings)).toContain(local);
  expect(await read(providers)).toContain('def cache()');
  await expect(read(signature)).rejects.toMatchObject({ code: 'ENOENT' });
  const removeAgain = await planModuleDeparture(root, 'notifications', 'remove');
  expect(removeAgain.blockers).toEqual([]);
}, 60000);
