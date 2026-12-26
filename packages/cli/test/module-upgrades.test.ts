import {
  appendFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import {
  moduleSupport,
  planModules,
  applyModules,
  initializeBackend,
  planBackendMigration,
  createConfiguredWorkspace,
  workspaceChoice,
  type WorkspaceTarget,
} from '@srijika/developer-engine';
import { catalog } from '../../developer-engine/src/backend/modules/catalog.js';
import { planInstall } from '../../developer-engine/src/backend/modules/planner.js';
import { reviewBundledUpgrade } from '../../developer-engine/src/backend/modules/upgrade.js';
import { writeModuleUpgrade } from '../../developer-engine/src/backend/modules/recovery.js';
import { workspaceAssets } from '../scripts/workspace-assets.mjs';
import { goStarter } from '../src/starters/go.js';
import { rustStarter } from '../src/starters/rust.js';

async function project(target: WorkspaceTarget) {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'sj-upgrade-')));
  onTestFinished(() => rm(parent, { recursive: true, force: true }));
  if (target === 'typescript') {
    await initializeBackend(parent, 'sqlite');
    return { root: parent, api: parent, options: {} };
  }
  const root = join(parent, 'shop');
  const config = workspaceChoice({ target, database: 'sqlite', apps: ['admin'] });
  const starter = target === 'go' ? goStarter : rustStarter;
  await createConfiguredWorkspace(root, config, starter(config, await workspaceAssets(target)));
  return { root, api: join(root, 'apps/api'), options: { app: 'api' } };
}

async function providers(api: string, target: 'rust' | 'go') {
  const file = 'src/shared/providers/' + (target === 'go' ? 'external.go' : 'external.rs');
  const path = join(api, file);
  await mkdir(join(api, 'src/shared/providers'), { recursive: true });
  await writeFile(
    path,
    target === 'go'
      ? 'package providers\nfunc Store() {}\nfunc Send() {}\n'
      : 'pub fn Store() {}\npub fn Send() {}\n',
  );
  const config = join(api, 'srijika.module-providers.json');
  await writeFile(
    config,
    JSON.stringify({
      version: 1,
      files: { file, symbol: 'Store' },
      delivery: { file, symbol: 'Send' },
    }),
  );
  return path;
}

for (const target of ['typescript', 'go', 'rust'] as const) {
  for (const { name, targets } of moduleSupport()) {
    if (targets[target].kind === 'unsupported') {
      it(
        'rejects unsupported ' + name + ' on ' + target,
        async () => {
          const { root, options } = await project(target);
          await expect(planModules(root, name, options)).rejects.toThrow(
            'Unsupported ' + target + ' module: ' + name,
          );
        },
        60000,
      );
      continue;
    }
    it(
      'installs, repeats and upgrades ' + name + ' on ' + target,
      async () => {
        const { root, api, options } = await project(target);
        if (target !== 'typescript' && targets[target].requires.length > 1)
          await providers(api, target);
        const plan = await planModules(root, name, options);
        expect(plan.target).toBe(target);
        const paths = plan.files.map((f) => f.path);
        if (target !== 'typescript') {
          expect(paths.filter((f) => f.endsWith('.ts') && !f.endsWith('.resource.ts'))).toEqual([]);
          if (targets[target].kind === 'builtin')
            expect(paths).toEqual(['apps/api/srijika.modules.json']);
          else
            expect(paths.some((file) => file.endsWith(target === 'go' ? '.go' : '.rs'))).toBe(true);
        }
        await applyModules(root, name, plan.planId, options);
        for (const f of plan.files)
          expect(await readFile(join(root, f.path), 'utf8')).toBe(f.source);
        const migration = await planBackendMigration(api, { target });
        expect(migration.sql).toEqual(plan.migration.script);
        const replay = await planModules(root, name, options);
        expect(replay.files.every((f) => f.status === 'unchanged')).toBe(true);
        expect(replay.migration.sql).toEqual([]);
        const changed = plan.files.find(
          (f) =>
            f.path.includes('/shared/modules/' + name.replace('-', '_') + '/') ||
            f.path.includes('/shared/modules/' + name + '/'),
        );
        if (changed) await appendFile(join(root, changed.path), '// local policy\n');
        const update = catalog.map((m) => {
          if (m.name !== name) return m;
          const resources = Object.fromEntries(
            Object.entries(m.resources).map(([id, fields]) => [
              id,
              { ...fields, revision: { type: 'integer' as const, required: false } },
            ]),
          );
          return { ...m, version: m.version + 1, resources };
        });
        await expect(planInstall(root, name, options, update)).rejects.toThrow(/module upgrade/);
        const reviewed = await reviewBundledUpgrade(root, name, options, update);
        const next = reviewed.plan;
        expect(next.blockers).toEqual([]);
        expect(next.planId).toBeTruthy();
        expect(next.versions[name]).toBe(plan.versions[name]! + 1);
        const updated = next.files.filter((f) => f.status === 'update').map((f) => f.path);
        expect(updated).toContain(paths.at(-1));
        if (targets[target].kind === 'builtin') expect(updated).toHaveLength(1);
        else expect(next.migration!.script).toContain('revision');
        await writeModuleUpgrade(reviewed.fs, reviewed.files, { api: reviewed.api });
        const upgraded = await planBackendMigration(api, { target, dryRun: true });
        expect(upgraded.sql).toBe(next.migration!.script);
        if (changed)
          expect(await readFile(join(root, changed.path), 'utf8')).toContain('// local policy');
        expect(
          (await planInstall(root, name, options, update)).files.every(
            (f) => f.status === 'unchanged',
          ),
        ).toBe(true);
      },
      60000,
    );
  }
}

it.each(['rust', 'go'] as const)(
  'checks real %s provider paths, symbols and stale source before writing',
  async (target) => {
    const { root, api, options } = await project(target);
    const name = 'file-upload';
    await expect(planModules(root, name, options)).rejects.toThrow(/files binding/);
    const file = await providers(api, target);
    const plan = await planModules(root, name, options);
    await appendFile(file, '// updated storage\n');
    await expect(applyModules(root, name, plan.planId, options)).rejects.toThrow(/Stale/);
    await writeFile(file, '// pub fn Store() {}\n// func Store() {}\n');
    await expect(planModules(root, name, options)).rejects.toThrow(/files binding/);
    const unsupported = {
      name: 'custom',
      version: 1,
      depends: ['roles'],
      resources: {},
      files: {},
    };
    await expect(planInstall(root, 'custom', options, [...catalog, unsupported])).rejects.toThrow(
      /Unsupported/,
    );
    expect(await readdir(api)).not.toContain('srijika.modules.json');
    expect(await readdir(join(api, 'src/shared'))).not.toContain('modules');
  },
  30000,
);

it.each(['typescript', 'rust', 'go'] as const)(
  'leaves %s untouched when migration history cannot be planned',
  async (target) => {
    const { root, api, options } = await project(target);
    const preview = await planModules(root, 'settings', options);
    const dir = join(api, 'migrations/srijika/000001');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'schema.json'), '{}');
    await writeFile(join(dir, 'up.sql'), '');
    await expect(applyModules(root, 'settings', preview.planId, options)).rejects.toThrow(
      /Missing sqlite.sql/,
    );
    expect(await readdir(api)).not.toContain('srijika.modules.json');
    expect(await readdir(join(api, 'src/features'))).not.toContain('settings');
  },
  30000,
);

it('rejects Go provider files ignored by the build and an incomplete identity installation', async () => {
  const { root, api, options } = await project('go');
  const path = await providers(api, 'go');
  const hidden = 'src/shared/providers/_store.go';
  await writeFile(join(api, hidden), await readFile(path));
  await writeFile(
    join(api, 'srijika.module-providers.json'),
    JSON.stringify({ version: 1, files: { file: hidden, symbol: 'Store' } }),
  );
  await expect(planModules(root, 'file-upload', options)).rejects.toThrow(/files binding/);
  await writeFile(join(root, 'runtime/go-identity/go.mod'), '');
  await expect(planModules(root, 'auth', options)).rejects.toThrow(/identity runtime/);
  expect(await readdir(api)).not.toContain('srijika.modules.json');
}, 30000);

it('respects existing Rust entry points and blocks a conflicting module before installation', async () => {
  const { root, api, options } = await project('rust');
  const entry = join(api, 'src/shared.rs');
  await writeFile(entry, 'pub mod local;\n');
  const plan = await planModules(root, 'settings', options);
  expect(plan.registration).toContain('existing shared');
  expect(plan.files.map((f) => f.path)).not.toContain('apps/api/src/shared/mod.rs');
  await writeFile(join(api, 'src/shared/modules.rs'), 'pub mod custom;\n');
  await expect(applyModules(root, 'settings', plan.planId, options)).rejects.toThrow(/conflict/);
  expect(await readFile(entry, 'utf8')).toBe('pub mod local;\n');
  expect(await readdir(api)).not.toContain('srijika.modules.json');
}, 30000);
