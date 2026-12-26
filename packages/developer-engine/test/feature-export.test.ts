import { createHash } from 'node:crypto';
import {
  cp,
  link,
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { it, expect, onTestFinished } from 'vitest';
import { exportFeature, planFeatureExport } from '../src/backend/modules/portable/index.js';
import { workspaceChoice } from '../src/backend/workspace-choice.js';

const feature = 'src/features/orders';
async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'feature-export-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  async function put(path: string, value: string) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), value);
  }
  return { root, put };
}

it('reviews one mixed-language owner and preserves exact bytes without taking another application', async () => {
  const { root, put } = await fixture();
  await cp(
    fileURLToPath(new URL('../../../examples/python-gateway/', import.meta.url)),
    join(root, 'api'),
    { recursive: true },
  );
  await put(
    'api/srijika.backend.json',
    JSON.stringify(workspaceChoice({ target: 'python', mode: 'hybrid', database: 'sqlite' })),
  );
  await put('api/srijika.database.json', JSON.stringify({ version: 1, driver: 'sqlite' }));
  await put('web/srijika.config.json', '{}');
  await put('web/' + feature + '/Other.tsx', 'export const Other = 2;');
  await put(
    'srijika.workspace.json',
    JSON.stringify({
      version: 3,
      apps: [
        { id: 'api', root: 'api', kind: 'api' },
        { id: 'web', root: 'web', kind: 'react' },
      ],
    }),
  );
  const path = 'api/' + feature;
  await put(path + '/README.md', '\ufeffSales\r\n');
  await put(path + '/test_sales.py', 'def test_sales():\n    assert True\n');
  const plan = await planFeatureExport(root, path);
  expect(plan.files.map((f) => f.kind).sort()).toEqual([
    'documentation',
    'operation',
    'operation',
    'schema',
    'test',
  ]);
  expect(plan.resources).toEqual(['orders']);
  expect(plan.operations).toEqual(['orders.create', 'orders.read', 'orders.summary']);
  expect(JSON.stringify(plan)).not.toContain('Other.tsx');
  expect(plan.blockers).toEqual([]);
  expect(plan.planId).toMatch(/^[0-9a-f]{64}$/);
  const snapshot = await exportFeature(root, path, plan.planId!);
  expect(snapshot.selection).toEqual(plan);
  expect([...snapshot.contents.keys()]).toEqual(plan.files.map((f) => f.path));
  for (const file of plan.files)
    expect(createHash('sha256').update(snapshot.contents.get(file.path)!).digest('hex')).toBe(
      file.sha256,
    );
  expect(Buffer.from(snapshot.contents.get(path + '/README.md')!).toString()).toBe(
    '\ufeffSales\r\n',
  );
  await put(path + '/README.md', 'Edited');
  await expect(exportFeature(root, path, plan.planId!)).rejects.toThrow(/stale/);
});

async function react() {
  const { root, put } = await fixture();
  await put('srijika.config.json', '{}');
  await put(feature + '/List.ui.tsx', 'export const List = 1;');
  return { root, put, plan: () => planFeatureExport(root, feature) };
}

it('reports shared dependencies and consumers without following them or leaking withheld paths', async () => {
  const { root, put, plan } = await react();
  await put(feature + '/List.ui.tsx', "import '../../shared/money/index.js';");
  await put('src/shared/money/index.ts', 'export const money = 1;');
  await put('src/features/refunds/Refund.ts', "import '../orders/List.ui.js';");
  await put(feature + '/slots/totals/parts/amount/Amount.ui.tsx', 'export const amount=2;');
  await put(feature + '/slots/hidden/Private.ts', 'export const hidden = 1;');
  await put(
    'srijika.disclosure.json',
    JSON.stringify({ version: 1, excludePaths: [feature + '/slots/hidden'] }),
  );
  for (const name of [
    '.env',
    '.tmp/child.ts',
    'secrets.ts',
    'records.json',
    'records/sales.ts',
    'credentials.py',
    'provider-credentials.ts',
    'local.sqlite',
  ])
    await put(feature + '/' + name, 'sensitive');
  const preview = await plan();
  expect(preview.files.map((f) => f.path)).toEqual([
    feature + '/List.ui.tsx',
    feature + '/slots/totals/parts/amount/Amount.ui.tsx',
  ]);
  expect(preview.edges).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: 'shared', related: 'src/shared/money/index.ts' }),
      expect.objectContaining({ kind: 'consumer', related: 'src/features/refunds/Refund.ts' }),
    ]),
  );
  expect(JSON.stringify(preview)).not.toMatch(/Private|hidden|sensitive|secret|credential|records/);
  expect(preview.blockers).toEqual([]);
  await expect(exportFeature(root, feature, '')).rejects.toThrow(/Missing/);
  const result = await exportFeature(root, feature, preview.planId!);
  expect(result.contents.size).toBe(2);
  await put('src/features/refunds/Refund.ts', 'export {};');
  await expect(exportFeature(root, feature, preview.planId!)).rejects.toThrow(/stale/);
  await put(feature + '/List.ui.tsx', "import './slots/hidden/Private.js';\nimport(somePath);");
  const blocked = await plan();
  expect(blocked.planId).toBeUndefined();
  expect(JSON.stringify(blocked)).not.toMatch(/Private|hidden/);
  expect(blocked.edges.some((e) => e.kind === 'unresolved')).toBe(true);
});

it('blocks collisions, untrusted content and stale or forged approvals', async () => {
  const { root, put, plan } = await react();
  await put(feature + '/README.md', 'apiKey = "withheld-value"');
  const withheld = await plan();
  expect(withheld.planId).toBeUndefined();
  expect(JSON.stringify(withheld)).not.toMatch(/withheld-value|README/);
  await put(feature + '/README.md', 'Safe');
  await put(
    'srijika.modules.json',
    JSON.stringify({
      version: 1,
      modules: {},
      files: { [feature + '/readme.md']: 'a'.repeat(64) },
    }),
  );
  const collision = await plan();
  expect(collision.blockers.join(' ')).toMatch(/lock already claims/);
  await expect(exportFeature(root, feature, 'f'.repeat(64))).rejects.toThrow(/blocked/);
});

it('refuses traversal, links, nested apps, invalid text and oversized files without echoing paths', async () => {
  const { root, put, plan } = await react();
  for (const bad of [
    root,
    '../orders',
    'src/features',
    'src/features/orders/slots',
    'src/features/../features/orders',
    'src\\features\\orders',
  ])
    await expect(planFeatureExport(root, bad)).rejects.toThrow(/Cannot inspect/);
  const file = join(root, feature, 'hidden.md');
  await symlink(join(root, 'srijika.config.json'), file);
  await expect(plan()).rejects.toThrow(/Cannot inspect/);
  await rm(file);
  await link(join(root, 'srijika.config.json'), file);
  await expect(plan()).rejects.toThrow(/Cannot inspect/);
  await rm(file);
  await writeFile(file, Buffer.of(255));
  await expect(plan()).rejects.toThrow(/Cannot inspect/);
  await writeFile(file, 'x'.repeat(1024 * 1024 + 1));
  await expect(plan()).rejects.toThrow(/Cannot inspect/);
  await rm(file);
  await put(feature + '/nested/srijika.config.json', '{}');
  await expect(plan()).rejects.toThrow(/Cannot inspect/);
});

it('withholds approval for distinct files under case-only directory aliases', async ({ skip }) => {
  const { root, put, plan } = await react();
  await put(feature + '/Slots/One.ts', 'export const one=1;');
  await put(feature + '/slots/Two.ts', 'export const two=2;');
  const entries = await readdir(join(root, feature));
  if (!entries.includes('Slots') || !entries.includes('slots')) skip();
  const preview = await plan();
  expect(preview.blockers.join(' ')).toContain('Directory conflict');
  expect(preview.planId).toBeUndefined();
});

it('checks omitted asset imports without revealing excluded names', async () => {
  const { put, plan } = await react();
  const view = feature + '/List.ui.tsx';
  await put(
    'srijika.disclosure.json',
    JSON.stringify({ version: 1, excludePaths: [feature + '/Theme.css'] }),
  );
  await put(feature + '/Theme.css', '.theme {}');
  await put(feature + '/List.css', '.list {}');
  await put('src/shared/layout.css', '.layout {}');
  await put(feature + '/config.json', '{}');
  await put(feature + '/image.png', 'sample');
  const allowed = "import './List.css';\nimport '../../shared/layout.css';";
  await put(view, allowed);
  const ready = await plan();
  expect(ready.planId).toBeDefined();
  expect(ready.edges).toContainEqual({
    kind: 'shared',
    path: view,
    line: 2,
    related: 'src/shared/layout.css',
  });
  await put(
    view,
    allowed +
      "\nimport './Theme.css';\nimport './config.json';\nimport './image.png?url';\nimport './missing.css';",
  );
  const blocked = await plan();
  expect(blocked.planId).toBeUndefined();
  expect(
    blocked.edges.filter((edge) => edge.kind === 'unresolved').map((edge) => edge.line),
  ).toEqual([3, 4, 5, 6]);
  expect(JSON.stringify(blocked)).not.toMatch(/Theme|config.json|image.png|missing.css/);
});
