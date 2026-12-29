import { link, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { inspectBackendArchitecture } from '../src/backend/architecture-only.js';
import {
  checkProductRules,
  loadProductRules,
  parseProductRules,
  productProfiles,
} from '../src/product-rules/index.js';

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'product-policy-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const path = (name: string) => join(root, name);
  async function write(name: string, text: string) {
    await mkdir(dirname(path(name)), { recursive: true });
    await writeFile(path(name), text);
  }
  const configure = (fields: Record<string, unknown>) =>
    write('srijika.rules.json', JSON.stringify({ version: 2, ...fields }));
  return { root, path, write, configure, check: () => checkProductRules(root) };
}

it.each(Object.entries(productProfiles))(
  'checks owner boundaries and test links in %s',
  async (profile, preset) => {
    const { check, configure, path, write } = await fixture();
    await configure({ profile });
    const owners = preset.ownersRoot;
    const empty = await check();
    expect(empty.ok).toBe(false);
    expect(empty.diagnostics[0]?.remediation).toContain(owners + '/' + preset.example);
    await write(owners + '/orders/price.ts', "export {price} from '../../shared/price';");
    await write(owners + '/stock/count.ts', 'export const count = 2;');
    await write('src/shared/price.ts', 'export const price = 5;');
    await write('tests/orders/price.test.ts', "import '../../" + owners + "/orders/price';");
    await write('tests/stock/count.spec.ts', "import '../../" + owners + "/stock/count';");
    const passing = await check();
    expect(passing).toMatchObject({
      version: 1,
      ok: true,
      enabled: true,
      checkedFiles: 5,
      diagnostics: [],
      truncated: false,
      policy: {
        profile,
        ownersRoot: owners,
        maxMeaningfulLines: 28,
        tests: { root: 'tests' },
      },
    });
    await write(
      owners + '/orders/price.ts',
      "// Private stock\nexport {count} from '../stock/count';",
    );
    await rm(path('tests/stock/count.spec.ts'));
    const failed = await check();
    expect(failed.ok).toBe(false);
    expect(failed.diagnostics).toMatchObject([
      { code: 'product/ownership', file: owners + '/orders/price.ts', line: 2, column: 21 },
      { code: 'product/missing-test', file: owners + '/stock/count.ts', line: 1 },
    ]);
    expect(failed.diagnostics[0]?.message).toContain(preset.purpose);
    for (const diagnostic of failed.diagnostics) {
      expect(diagnostic.message).toBeTruthy();
      expect(diagnostic.remediation).toBeTruthy();
    }
  },
);

it('resolves custom aliases, counts meaningful lines and checks scoped package subpaths', async () => {
  const { configure, write, check } = await fixture();
  expect(
    parseProductRules('{"version":2,"profile":"custom","ownersRoot":"domains"}')
      ?.maxMeaningfulLines,
  ).toBe(28);
  await configure({
    profile: 'custom',
    ownersRoot: 'modules',
    sharedRoot: 'common',
    maxMeaningfulLines: 2,
    tests: { root: 'checks' },
    libraries: { allow: ['@demo/maps'], deny: ['old-ui'] },
  });
  await write('tsconfig.json', '{"compilerOptions":{"paths":{"@local/*":["modules/*"]}}}');
  await write(
    'modules/venue/map.ts',
    "// Map\n\nimport '@demo/maps/geo';\nimport 'old-ui/panel';\nimport 'other';",
  );
  await write('modules/menu/menu.ts', 'export const price = 2;');
  await write('common/util.ts', "import type {Price} from '@local/menu/menu';");
  await write('checks/menu/menu.spec.ts', "import type {Price} from '@local/menu/menu';");
  await write('checks/venue/venue.test.ts', "import '@local/venue/map';");
  const report = await check();
  expect(report.diagnostics).toMatchObject([
    { code: 'product/ownership', file: 'common/util.ts' },
    { code: 'product/line-limit', file: 'modules/venue/map.ts', line: 5 },
    { code: 'product/library', line: 4 },
    { code: 'product/library', line: 5 },
    { code: 'product/missing-test', file: 'modules/menu/menu.ts' },
  ]);
  await write('common/util.ts', 'export const shared = true;');
  await write('checks/menu/menu.spec.ts', "import '@local/menu/menu';");
  await write('modules/venue/map.ts', "import '@demo/maps/geo';\nthrow new Error('never run');");
  expect(await check()).toMatchObject({ ok: true, diagnostics: [] });
});

it('keeps absent, legacy and explicitly disabled policies out of product source scans', async () => {
  const { root, write, configure, check } = await fixture();
  await write('src/features/cart/invalid.ts', 'let = ;');
  const inactive = { ok: true, enabled: false, checkedFiles: 0, diagnostics: [], policy: null };
  expect(await check()).toMatchObject(inactive);
  await configure({ version: 1, maxMeaningfulLines: 80 });
  expect(await check()).toMatchObject(inactive);
  await configure({ profile: 'api', enabled: false, backend: { maxMeaningfulLines: 80 } });
  const policy = await loadProductRules(root);
  expect(policy).toMatchObject({ maxMeaningfulLines: 28, backend: { maxMeaningfulLines: 80 } });
  expect(await check()).toMatchObject({ ...inactive, policy });
  await configure({ profile: 'api', tests: false });
  expect((await check()).diagnostics).toMatchObject([{ code: 'product/syntax' }]);
  await write('src/features/cart/invalid.ts', 'export {};');
  expect((await check()).ok).toBe(true);
});

it('rejects duplicate fields, unknown options, unsafe directories, invalid limits and conflicting packages', () => {
  for (const source of [
    '{',
    'null',
    '[]',
    '{}',
    '{"version":2,"profile":"api","profi\\u006ce":"crm"}',
    '{"version":2,"profile":"game","__proto__":"value"}',
    '{"version":1,"maxMeaningfulLines":28,"extra":true}',
    JSON.stringify({ version: 1, maxMeaningfulLines: 0 }),
    ...[
      { profile: 'unknown' },
      { version: 3 },
      { profile: 'custom' },
      { command: 'echo' },
      { enabled: 1 },
      { enabled: false, ownersRoot: '../escape' },
      { ownersRoot: '/tmp' },
      { ownersRoot: 'C:\\root' },
      { sharedRoot: 'src//shared' },
      { sharedRoot: 'src/CON' },
      { ownersRoot: 'src/features.' },
      { ownersRoot: 'src' },
      { tests: { root: 'SRC/SHARED/tests' } },
      { ownersRoot: 'node_modules/owners' },
      { tests: true },
      { tests: { root: 'checks', run: true } },
      { maxMeaningfulLines: 0 },
      { maxMeaningfulLines: 1.5 },
      { maxMeaningfulLines: 262145 },
      { backend: { maxMeaningfulLines: '5' } },
      { libraries: { allow: ['*'] } },
      { libraries: { allow: ['@demo/maps/geo'] } },
      { libraries: { allow: ['node:fs'] } },
      { libraries: { allow: ['d3'], deny: ['d3'] } },
      { libraries: { allow: ['d3', 'd3'] } },
      { libraries: { scripts: [] } },
      { libraries: { deny: ['https://example.invalid'] } },
    ].map((fields) => JSON.stringify({ version: 2, profile: 'saas', ...fields })),
    ' '.repeat(4096) + '{}',
  ])
    expect(() => parseProductRules(source), source).toThrow('srijika.rules.json');
});

it('reports malformed layouts and unknown edges while isolating nested projects', async () => {
  const { write, configure, check } = await fixture();
  await configure({ profile: 'api', tests: false });
  expect((await check()).diagnostics).toMatchObject([
    { code: 'product/owner-layout', file: 'srijika.rules.json' },
  ]);
  await write('src/features/child/srijika.config.json', '{}');
  await write('src/features/child/nested.ts', 'const = invalid;');
  await write('src/features/private/srijika.rules.json', '{}');
  await write('src/features/private/nested.ts', 'const = invalid;');
  await write(
    'src/features/account/data.ts',
    "import(name);\nimport './missing';\nconst load=require;",
  );
  await write('src/features/account/native.py', 'pass');
  await write('src/features/orphan.ts', 'export {};');
  const report = await check();
  expect(report.checkedFiles).toBe(2);
  expect(report.diagnostics.map((item) => item.code)).toEqual([
    'product/unresolved-import',
    'product/unresolved-import',
    'product/unresolved-import',
    'product/unsupported',
    'product/owner-layout',
  ]);
});

it('bounds diagnostics and fails closed on an oversized script', async () => {
  const { check, configure, write } = await fixture();
  await configure({ profile: 'saas', tests: false, libraries: { deny: ['bad-lib'] } });
  await write('src/features/task/index.ts', "import 'bad-lib';\n".repeat(501));
  const report = await check();
  expect(report).toMatchObject({ ok: false, truncated: true });
  expect(report.diagnostics).toHaveLength(500);
  await write('src/features/task/index.ts', ' '.repeat(512 * 1024 + 1));
  await expect(check()).rejects.toThrow(/read limit/);
});

it.skipIf(process.platform === 'win32')(
  'refuses linked policies, linked source files and symlink roots',
  async () => {
    const { configure, check, path, write } = await fixture();
    await configure({ profile: 'saas', tests: false });
    await link(path('srijika.rules.json'), path('other.json'));
    await expect(check()).rejects.toThrow(/hard links/);
    await rm(path('other.json'));
    await write('src/features/one/index.ts', 'export {};');
    await link(path('src/features/one/index.ts'), path('other.ts'));
    await expect(check()).rejects.toThrow(/hard links/);
    await rm(path('other.ts'));
    await symlink(path('src/features'), path('src/shared'), 'dir');
    await expect(check()).rejects.toThrow(/symbolic link/);
  },
);

it('keeps the backend limit independent of product overrides across v1 migration', async () => {
  const { root, write, configure, check } = await fixture();
  const backend = async () => (await inspectBackendArchitecture(root, 'typescript')).diagnostics;
  await write('src/features/orders/price.ts', 'export {};\n'.repeat(30));
  await configure({ version: 1, maxMeaningfulLines: 30 });
  expect(await backend()).toEqual([]);
  await configure({ profile: 'api', tests: false, maxMeaningfulLines: 50 });
  expect((await check()).ok).toBe(true);
  expect(await backend()).toMatchObject([{ code: 'backend/line-limit', line: 29 }]);
  await configure({ profile: 'api', tests: false, backend: { maxMeaningfulLines: 30 } });
  expect(await backend()).toEqual([]);
  expect((await check()).diagnostics).toMatchObject([{ code: 'product/line-limit', line: 29 }]);
  await configure({ profile: 'api', enabled: false, backend: { maxMeaningfulLines: 30 } });
  expect(await backend()).toEqual([]);
  expect((await check()).enabled).toBe(false);
  await configure({ profile: 'api', backend: { maxMeaningfulLines: 0 } });
  await expect(backend()).rejects.toThrow('srijika.rules.json');
});
