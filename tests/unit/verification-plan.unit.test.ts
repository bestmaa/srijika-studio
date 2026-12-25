import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { runSrijikaCli } from '../../packages/cli/src/cli';
import {
  loadProjectImpact,
  planAffectedTests,
  verificationPlan,
} from '../../packages/developer-engine/src';

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'verification-plan-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const save = async (file: string, source: string) => {
    const path = join(root, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, source);
  };
  await save('srijika.config.json', '{}');
  await save('src/shared/price.mjs', 'export const price=10;');
  await save('src/details.mjs', "import './shared/price.mjs';");
  await save(
    'src/details.test.mjs',
    "import './details.mjs'; throw new Error('Never run tests during planning');",
  );
  await save('src/cart.test.mjs', "import './shared/price.mjs';");
  await save('src/login.test.mjs', 'export const login = true;');
  return { root, save };
}

it('matches a known complete suite for local and shared edits, preserving the reasons for each test', async () => {
  const { root } = await fixture();
  const complete = ['src/cart.test.mjs', 'src/details.test.mjs', 'src/login.test.mjs'];
  const { graph } = await loadProjectImpact(root);
  expect(planAffectedTests(graph, [], true).tests.map((test) => test.file)).toEqual(complete);
  const local = await verificationPlan(root, ['src/details.mjs']);
  expect(local).toMatchObject({
    mode: 'affected',
    execution: null,
    revision: graph.revision,
    requiredChecksPreserved: true,
    requiredUnitChecks: [
      {
        file: 'src/details.test.mjs',
        runner: 'unverified',
        reasons: [{ selector: 'file:src/details.mjs', via: 'file/src/details.mjs' }],
      },
    ],
    integrationChecks: [],
    fullCiTriggers: [],
  });
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    const status = await runSrijikaCli([
      'verification-plan',
      'src/shared/price.mjs',
      '--project',
      root,
      '--revision',
      graph.revision,
      '--json',
    ]);
    expect(status).toBe(0);
    const result = JSON.parse(String(log.mock.lastCall?.[0])) as typeof local;
    expect(result.requiredUnitChecks.map((test) => test.file)).toEqual(complete.slice(0, 2));
    expect(result.execution).toBeNull();
  } finally {
    log.mockRestore();
  }
});

it('requires full verification for stale evidence, unresolved callers, migrations and unknown schemas', async () => {
  const { root, save } = await fixture();
  const original = await verificationPlan(root, ['src/details.mjs']);
  await save('src/details.mjs', "import './shared/price.mjs'; export const count=1;");
  const stale = await verificationPlan(root, ['src/details.mjs'], original.revision!);
  expect(stale.mode).toBe('full');
  expect(stale.fullCiTriggers[0]?.files).toEqual(['src/details.mjs']);
  expect(stale.fullCiTriggers[0]?.reason).toContain('Stale');
  await save('src/caller.mjs', 'export const call = name => import(name);');
  await save('migrations/001.sql', 'CREATE TABLE example(id int);');
  const migration = await verificationPlan(root, ['migrations/001.sql', 'src/details.mjs']);
  expect(migration.mode).toBe('full');
  expect(migration.integrationChecks).toContainEqual(
    expect.objectContaining({ kind: 'migration', file: 'migrations/001.sql' }),
  );
  expect(migration.fullCiTriggers.map((item) => item.reason).join(' ')).toMatch(
    /Unresolved connection in src\/caller/,
  );
  const schema = await verificationPlan(root, ['contracts/public.proto']);
  expect(schema).toMatchObject({
    mode: 'full',
    integrationChecks: [{ kind: 'contract', file: 'contracts/public.proto' }],
  });
  await expect(verificationPlan(root, ['../escape'])).rejects.toThrow();
});

it('reports an unsupported runner and withholds excluded cross-file evidence', async () => {
  const { root, save } = await fixture();
  await save('src/browser.test.tsx', "import './details.mjs';");
  const plan = await verificationPlan(root, ['src/details.mjs']);
  expect(plan.mode).toBe('full');
  expect(plan.requiredUnitChecks).toContainEqual(
    expect.objectContaining({ file: 'src/browser.test.tsx', runner: 'unsupported' }),
  );
  await save(
    'srijika.disclosure.json',
    JSON.stringify({ version: 1, excludePaths: ['src/browser.test.tsx'] }),
  );
  const hidden = await verificationPlan(root, ['src/details.mjs']);
  expect(hidden.mode).toBe('full');
  expect(JSON.stringify(hidden)).not.toContain('browser.test.tsx');
  const direct = await verificationPlan(root, ['src/browser.test.tsx']);
  expect(direct.mode).toBe('full');
  expect(JSON.stringify(direct)).not.toContain('browser.test.tsx');
});

it('resolves a configured local feature owner', async () => {
  const { root, save } = await fixture();
  await save('src/features/cart/Cart.ui.tsx', 'export const Cart = () => null;');
  const plan = await verificationPlan(root, ['src/features/cart/Cart.ui.tsx']);
  expect(plan.changedOwners).toEqual([
    { app: '.', owner: 'cart', file: 'src/features/cart/Cart.ui.tsx' },
  ]);
});
