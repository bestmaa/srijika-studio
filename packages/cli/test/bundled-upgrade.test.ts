import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import {
  applyModuleDeparture,
  planModuleDeparture,
  createConfiguredWorkspace,
  workspaceChoice,
} from '@srijika/developer-engine';
import { catalog } from '../../developer-engine/src/backend/modules/catalog.js';
import { readInstallation } from '../../developer-engine/src/backend/modules/lifecycle/inspection.js';
import { install, planInstall } from '../../developer-engine/src/backend/modules/planner.js';
import { reviewBundledUpgrade } from '../../developer-engine/src/backend/modules/upgrade.js';
import { workspaceAssets } from '../scripts/workspace-assets.mjs';
import { goStarter } from '../src/starters/go.js';
import { pythonStarter } from '../src/starters/python.js';
import { rustStarter } from '../src/starters/rust.js';

for (const target of ['typescript', 'go', 'rust', 'python'] as const) {
  it(
    'pins project-owned and unrelated older templates on ' + target,
    async () => {
      const parent = await realpath(await mkdtemp(join(tmpdir(), 'bundled-upgrade-')));
      onTestFinished(() => rm(parent, { recursive: true, force: true }));
      const root = join(parent, 'service');
      const choice = workspaceChoice({
        target,
        database: 'sqlite',
        apps: ['admin'],
        auth: 'builtin',
      });
      const starter =
        target === 'go'
          ? goStarter
          : target === 'rust'
            ? rustStarter
            : target === 'python'
              ? pythonStarter
              : null;
      await createConfiguredWorkspace(
        root,
        choice,
        starter ? starter(choice, await workspaceAssets(target)) : {},
      );
      const options = { app: 'api' };
      const initial = await planInstall(root, ['settings', 'reporting'], options, catalog);
      await install(root, ['settings', 'reporting'], initial.planId, options, catalog);
      const paths = initial.files
        .filter(({ path }) => path.includes('/modules/settings/'))
        .map(({ path }) => path);
      expect(paths.length).toBeGreaterThan(0);
      const values = await Promise.all(paths.map((path) => readFile(join(root, path), 'utf8')));
      const ejection = await planModuleDeparture(root, 'settings', 'eject', options);
      await applyModuleDeparture(root, 'settings', 'eject', ejection.planId, options);
      const bumped = catalog.map((item) =>
        item.name === 'settings' || item.name === 'reporting'
          ? { ...item, version: item.version + 1 }
          : item,
      );
      const status = await readInstallation(root, options, bumped);
      expect(status.report.modules).toContainEqual(
        expect.objectContaining({ name: 'settings', version: 1, ejected: true }),
      );
      const addition = await planInstall(root, 'inventory', options, bumped);
      expect(addition.versions).toMatchObject({ settings: 1, reporting: 1, inventory: 1 });
      expect(addition.files.some(({ path }) => paths.includes(path))).toBe(false);
      await install(root, 'inventory', addition.planId, options, bumped);
      expect(await Promise.all(paths.map((path) => readFile(join(root, path), 'utf8')))).toEqual(
        values,
      );
      const report = await reviewBundledUpgrade(root, 'reporting', options, bumped);
      expect(report.plan).toMatchObject({
        from: 1,
        to: 2,
        blockers: [],
        versions: { settings: 1, reporting: 2, inventory: 1 },
      });
      const incompatible = bumped.map((item) =>
        item.name === 'inventory'
          ? { ...item, version: item.version + 1, depends: [...item.depends, 'settings'] }
          : item,
      );
      const blocked = await reviewBundledUpgrade(root, 'inventory', options, incompatible);
      expect(blocked.plan.blockers).toContain(
        'Review the pinned dependency before updating: settings.',
      );
      expect(blocked.plan).not.toHaveProperty('planId');
    },
    30000,
  );
}
