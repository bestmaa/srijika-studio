import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import {
  applyModuleActivation,
  planModuleActivation,
} from '../src/backend/modules/activation/index.js';
import {
  applyModuleDeparture,
  planModuleDeparture,
} from '../src/backend/modules/lifecycle/departure.js';
import { inspectInstalledModules } from '../src/backend/modules/lifecycle/inspection.js';
import { registry } from '../src/backend/modules/runtime.js';
import { business, games, services } from './service-fixture.js';

it('disables, restores and removes each service independently of existing modules', async () => {
  const additions = [...business, ...games];
  const root = await services(['audit', 'notifications', 'settings', 'billing', ...additions]);
  const source = () => readFile(join(root, 'src/shared/modules/index.ts'), 'utf8');
  const original = await source();
  expect(original.trimEnd().split('\n').length).toBeLessThanOrEqual(28);
  for (const name of additions) {
    const plan = await planModuleActivation(root, name, 'disable');
    await applyModuleActivation(root, name, 'disable', plan.planId);
    const disabled = await source();
    expect(disabled).not.toContain('./' + name + '/index.ts');
    expect(disabled).toContain('./notifications/index.ts');
    for (const other of additions.filter((item) => item !== name))
      expect(disabled).toContain('./' + other + '/index.ts');
    const restore = await planModuleActivation(root, name, 'enable');
    await applyModuleActivation(root, name, 'enable', restore.planId);
    expect(await source()).toBe(original);
  }
  for (const name of additions) {
    const remove = await planModuleDeparture(root, name, 'remove');
    await applyModuleDeparture(root, name, 'remove', remove.planId);
    await expect(
      readFile(join(root, 'src/shared/modules', name, 'client.ts')),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  }
  const report = await inspectInstalledModules(root);
  expect(report.retained.sort()).toEqual([...additions].sort());
  expect(await source()).toBe(registry(report.modules.map((item) => item.name)));
  expect(await source()).toContain('./billing/index.ts');
}, 60000);
