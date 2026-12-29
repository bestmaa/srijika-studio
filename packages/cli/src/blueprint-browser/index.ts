import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  type ProductBlueprintPlan,
  browserConfig,
  checkProductRules,
  parseBrowserProfile,
  validateBrowserFiles,
} from '@srijika/developer-engine';
import { browserFiles } from '../browser/templates.js';
import { game } from './game.js';
import { grid } from './grid.js';
import { guide } from './guide.js';
import { addOwners } from './owners.js';
import { sculpture } from './sculpture.js';

export async function writeBrowserBlueprint(
  root: string,
  name: string,
  plan: ProductBlueprintPlan,
) {
  const { blueprint, contracts } = plan;
  if (!contracts.browser || (blueprint.id !== 'game' && blueprint.id !== 'custom'))
    throw new Error('Choose a game or custom browser blueprint.');
  const { profile, engine } = blueprint;
  const files = browserFiles(contracts.levels ? 'phaser' : engine);
  if (contracts.levels) {
    game(files, engine === 'phaser');
    grid(files, name, engine === 'phaser');
  }
  if (engine === 'three') sculpture(files);
  addOwners(files, plan);
  const json = (value: unknown) => JSON.stringify(value, null, 2);
  const pkg = JSON.parse(files['package.json'] ?? '{}') as { scripts?: Record<string, string> };
  files['package.json'] = json({
    name,
    private: true,
    type: 'module',
    ...pkg,
    scripts: { ...pkg.scripts, test: 'node --test' },
  });
  files[browserConfig] = json(contracts.browser);
  files['srijika.rules.json'] = json({
    version: 2,
    profile,
    ownersRoot: 'public/src/features',
    sharedRoot: 'public/src/shared',
    tests: { root: 'tests/owners' },
  });
  files['README.md'] = guide(name, plan);
  const report = validateBrowserFiles(
    new Map(Object.entries(files)),
    parseBrowserProfile(files[browserConfig]),
  );
  if (report.diagnostics.length) throw new Error(JSON.stringify(report.diagnostics));
  await mkdir(root);
  for (const [relative, source] of Object.entries(files)) {
    const path = join(root, relative);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, source.trimEnd() + '\n', { flag: 'wx' });
  }
  const policy = await checkProductRules(root);
  if (!policy.ok) throw new Error(JSON.stringify(policy.diagnostics));
}
