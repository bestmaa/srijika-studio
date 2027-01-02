import { access, link, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  guardRevision,
  inspectBrowserProject,
  planProductBlueprint,
} from '@srijika/developer-engine';
import { expect, it, onTestFinished, vi } from 'vitest';
import { writeBrowserBlueprint } from '../src/blueprint-browser/index.js';
import { planGuardTests, runGuardTests } from '../src/guard-tests.js';

const passing = `
import assert from 'node:assert/strict';
import test from 'node:test';
test('works', () => assert.equal(1, 1));
`;

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'guard-tests-'));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  async function save(path: string, source: string) {
    const destination = join(root, path);
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, source);
  }
  await save('srijika.config.json', '{}');
  await save('package.json', JSON.stringify({ scripts: { test: 'node --test' } }));
  return {
    root,
    save,
    plan: async (changed: string[] = []) =>
      planGuardTests(root, changed, await guardRevision(root)),
    run: (planId: string, changed: string[] = []) => runGuardTests(root, changed, planId),
  };
}

it('accepts passing Node tests from a browser starter and keeps runtime imports browser-only', async () => {
  const { root, save } = await fixture();
  const browser = join(root, 'browser');
  await writeBrowserBlueprint(
    browser,
    'sample',
    planProductBlueprint({ version: 1, id: 'game', engine: 'vanilla' }),
  );
  await save('browser/tests/preview.test.mjs', passing);
  expect((await inspectBrowserProject(browser)).diagnostics).toEqual([]);
  const revision = await guardRevision(browser);
  const plan = await planGuardTests(browser, [], revision);
  expect(plan).toMatchObject({ scope: 'full', blocked: [] });
  expect(plan.files).toContain('tests/preview.test.mjs');
  expect(plan.files.some((file) => file.startsWith('tests/owners/'))).toBe(true);
  expect(await guardRevision(browser)).toBe(revision);
  expect(await runGuardTests(browser, [], plan.planId)).toEqual({
    status: 'passed',
    count: plan.files.length,
    scope: 'full',
  });
  await save('browser/public/src/main.js', "import test from 'node:test';");
  const runtime = (await inspectBrowserProject(browser)).diagnostics.find(
    ({ file }) => file === 'public/src/main.js',
  );
  expect(runtime?.message).toContain('node:test');
});

it('selects graph-covered changes and expands to full verification for incomplete impact', async () => {
  const { save, plan, run } = await fixture();
  await save('price.mjs', 'export const price = 1;');
  await save('price.test.mjs', `import './price.mjs';` + passing);
  await save('other.test.mjs', passing);
  const changed = ['price.mjs'];
  const affected = await plan(changed);
  expect(affected).toMatchObject({ scope: 'affected', files: ['price.test.mjs'], blocked: [] });
  expect(await run(affected.planId, changed)).toEqual({
    status: 'passed',
    count: 1,
    scope: 'affected',
  });
  expect(await plan(['deleted.mjs', 'price.mjs'])).toMatchObject({
    scope: 'full',
    files: ['other.test.mjs', 'price.test.mjs'],
    warnings: [expect.stringContaining('Impact coverage is incomplete')],
  });
  await save('file/price.mjs', 'export const price = 2;');
  expect(await plan(['file/price.mjs'])).toMatchObject({ scope: 'full' });
  await save('dynamic.mjs', 'export const load = path => import(path);');
  expect(await plan(changed)).toMatchObject({ scope: 'full', blocked: [] });
});

it('runs no project code during preview or with stale, altered-scope and arbitrary approval', async () => {
  const { root, save, plan, run } = await fixture();
  const marker = join(root, 'ran');
  await save(
    'value.test.mjs',
    passing +
      `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(marker)}, 'ran');`,
  );
  const initial = await plan();
  await expect(access(marker)).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(run(initial.planId, ['value.test.mjs'])).rejects.toThrow(/stale/);
  await expect(run('f'.repeat(64))).rejects.toThrow(/stale/);
  await save('unrelated.txt', 'The approved project has changed.');
  await expect(run(initial.planId)).rejects.toThrow(/stale/);
  await expect(access(marker)).rejects.toMatchObject({ code: 'ENOENT' });
});

it.each([
  ["test('fails', () => assert.equal(1, 2));", 'failed'],
  ["test.skip('deferred', () => assert.equal(1, 2));", 'missing'],
  ["test.todo('deferred', () => assert.equal(1, 2));", 'missing'],
  ["test('parent', t => t.test('child', { skip: true }, () => {}));", 'missing'],
  ["test.describe.skip('suite', () => test.it('case', () => {}));", 'missing'],
] as const)('withholds evidence when a passing file also has %s', async (extra, status) => {
  const { save, plan, run } = await fixture();
  await save('example.test.mjs', passing + extra);
  expect(await run((await plan()).planId)).toMatchObject({ status });
});

it('requires real test cases in every file', async () => {
  const { save, plan, run } = await fixture();
  expect(await run((await plan()).planId)).toEqual({ status: 'missing', count: 0, scope: 'full' });
  await save('empty.test.mjs', 'export const ready = true;');
  await save('example.test.mjs', passing);
  expect(await run((await plan()).planId)).toEqual({ status: 'missing', count: 1, scope: 'full' });
});

it('does not preload a module from inherited Node options', async () => {
  const { root, save, plan, run } = await fixture();
  await save('preload.cjs', "throw Error('The preload must stay outside the runner.');");
  await save('example.test.mjs', passing);
  vi.stubEnv('NODE_OPTIONS', '--require=' + join(root, 'preload.cjs'));
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  expect(await run((await plan()).planId)).toEqual({ status: 'passed', count: 1, scope: 'full' });
});

it('blocks custom commands and unsupported formats without running an otherwise selected file', async () => {
  const { root, save, plan, run } = await fixture();
  const marker = join(root, 'ran');
  await save(
    'example.test.mjs',
    passing +
      `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(marker)}, 'ran');`,
  );
  await save(
    'package.json',
    JSON.stringify({ scripts: { test: 'node --test && npm run integration' } }),
  );
  const custom = await plan();
  expect(custom.blocked.join(' ')).toMatch(/unsupported test runner/);
  expect(await run(custom.planId)).toMatchObject({ status: 'missing' });
  await save('package.json', '{}');
  await save('unsupported.test.tsx', 'export {};');
  const unsupported = await plan();
  expect(unsupported.blocked.join(' ')).toMatch(/unsupported runner or file format/);
  expect(await run(unsupported.planId)).toMatchObject({ status: 'missing' });
  await expect(access(marker)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('withholds hidden and excluded tests and refuses linked test entries', async () => {
  const { root, save, plan } = await fixture();
  await save('visible.test.mjs', passing);
  await save('.hidden/hidden.test.mjs', passing);
  await save('private-test/withheld.test.mjs', passing);
  await save(
    'srijika.disclosure.json',
    JSON.stringify({ version: 1, excludePaths: ['private-test'] }),
  );
  const withheld = await plan();
  expect(withheld.files).toEqual(['visible.test.mjs']);
  expect(withheld.blocked.join(' ')).toMatch(/hidden, withheld, or unsafe/);
  const revision = await guardRevision(root);
  await link(join(root, 'visible.test.mjs'), join(root, 'alias.test.mjs'));
  expect((await planGuardTests(root, [], revision)).files).toEqual([]);
  await symlink(join(root, 'visible.test.mjs'), join(root, 'link.test.mjs'));
  expect((await planGuardTests(root, [], revision)).blocked.join(' ')).toMatch(/safely inventory/);
});

it('invalidates results if selected tests change the reviewed checkout', async () => {
  const { save, plan, run } = await fixture();
  await save(
    'mutating.test.mjs',
    passing + "import { writeFileSync } from 'node:fs'; writeFileSync('created.txt', 'changed');",
  );
  await expect(run((await plan()).planId)).rejects.toThrow(/changed during/);
});
