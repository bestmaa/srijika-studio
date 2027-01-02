import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, it, onTestFinished } from 'vitest';
import {
  checkProductRules,
  inspectBrowserProject,
  planProductBlueprint,
  readGameManifest,
  type ProductBlueprintInput,
} from '@srijika/developer-engine';
import { writeBrowserBlueprint } from '../src/blueprint-browser/index.js';

async function temporaryRoot() {
  const parent = await mkdtemp(join(tmpdir(), 'blueprint-browser-'));
  onTestFinished(() => rm(parent, { recursive: true, force: true }));
  return parent;
}

async function contents(root: string) {
  const paths = await readdir(root, { recursive: true, withFileTypes: true });
  return Promise.all(
    paths
      .filter((file) => file.isFile())
      .map(async (file) => {
        const path = join(file.parentPath, file.name);
        return [path.slice(root.length), await readFile(path, 'utf8')] as const;
      }),
  ).then((items) => items.sort(([left], [right]) => left.localeCompare(right)));
}

const combinations: ProductBlueprintInput[] = [
  { version: 1, id: 'game' },
  { version: 1, id: 'game', engine: 'vanilla' },
  { version: 1, id: 'custom', engine: 'three' },
  { version: 1, id: 'custom', engine: 'phaser' },
  {
    version: 1,
    id: 'custom',
    engine: 'vanilla',
    profile: 'saas',
    libraries: ['@shop/forms/input'],
    owners: ['history', 'lantern'],
    dependencies: { history: ['lantern'] },
  },
];

it.each(combinations)(
  'writes reproducible, independently testable $id sources with $engine',
  async (input) => {
    const parent = await temporaryRoot(),
      root = join(parent, 'first'),
      copy = join(parent, 'second');
    const plan = planProductBlueprint(input);
    await writeBrowserBlueprint(root, 'sample', plan);
    await writeBrowserBlueprint(copy, 'sample', plan);
    expect(await contents(copy)).toEqual(await contents(root));
    const browser = await inspectBrowserProject(root);
    expect(browser.diagnostics).toEqual([]);
    const policy = await checkProductRules(root);
    expect(policy.diagnostics).toEqual([]);
    expect(policy.policy?.profile).toBe(plan.blueprint.profile);
    const guide = await readFile(join(root, 'README.md'), 'utf8');
    for (const name of plan.blueprint.libraries) expect(guide).toContain(name);
    await promisify(execFile)(process.execPath, ['--test'], {
      cwd: root,
      timeout: 15000,
    });
    for (const owner of plan.ownerOrder)
      expect(await readdir(join(root, 'tests/owners', owner))).toContain(
        owner === plan.primaryOwner ? 'flow.test.mjs' : 'progress.test.mjs',
      );
    const pkg = await readFile(join(root, 'package.json'), 'utf8');
    if (plan.blueprint.engine === 'vanilla') expect(pkg).not.toContain('dependencies');
    else {
      expect(pkg).toContain(plan.blueprint.engine);
      expect(guide).toContain('npm run vendor');
      expect(guide).toContain('?engine=' + plan.blueprint.engine);
    }
    if (plan.contracts.levels) {
      expect(browser.edges).toContainEqual(
        expect.objectContaining({ from: 'tests/harbor.test.mjs', to: 'level:harbor' }),
      );
      const levels = join(root, 'public/levels.json');
      const source = await readFile(levels, 'utf8');
      expect(plan.contracts.levels).toBe('grid-v2');
      const manifest = readGameManifest(source);
      expect(manifest.levels.map((level) => level.id)).toEqual(['harbor', 'summit']);
    }
    await writeFile(join(root, 'README.md'), 'My notes');
    await expect(writeBrowserBlueprint(root, 'sample', plan)).rejects.toMatchObject({
      code: 'EEXIST',
    });
    expect(await readFile(join(root, 'README.md'), 'utf8')).toBe('My notes');
  },
  25000,
);

it('keeps mapped tests private and rejects scripts outside the supported layout', async () => {
  const root = join(await temporaryRoot(), 'sample');
  const plan = planProductBlueprint({ version: 1, id: 'custom', owners: ['lantern', 'alerts'] });
  await writeBrowserBlueprint(root, 'sample', plan);
  await writeFile(
    join(root, 'tests/owners/alerts/progress.test.mjs'),
    "import '../../../public/src/features/lantern/lantern.js';",
  );
  await writeFile(join(root, 'tests/owners/alerts/other.js'), 'export {};');
  const result = await inspectBrowserProject(root);
  expect(result.diagnostics.map((issue) => issue.message)).toEqual(
    expect.arrayContaining([
      expect.stringContaining('Private owner import'),
      expect.stringContaining('Expected an owned browser script'),
    ]),
  );
  expect((await checkProductRules(root)).ok).toBe(false);
});

it('declines service plans before creating a destination', async () => {
  const parent = await temporaryRoot();
  const plan = planProductBlueprint({ version: 1, id: 'crm' });
  await expect(writeBrowserBlueprint(join(parent, 'crm'), 'crm', plan)).rejects.toThrow(
    'browser blueprint',
  );
  expect(await readdir(parent)).toEqual([]);
});
