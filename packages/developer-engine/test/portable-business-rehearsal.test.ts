import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, it, onTestFinished } from 'vitest';
import { inspectBackendArchitecture } from '../src/backend/architecture-only.js';
import { inspectBackend } from '../src/backend/compiler.js';
import { initializeBackend } from '../src/backend/database.js';
import { createBackendHttpApp } from '../src/backend/http.js';
import type { RuntimeBindings } from '../src/backend/operation-types.js';
import { planBackendMigration, runBackendMigrations } from '../src/backend/migrations.js';
import {
  applyModuleActivation,
  planModuleActivation,
} from '../src/backend/modules/activation/index.js';
import { applyModules, planModules } from '../src/backend/modules/index.js';
import {
  applyArchiveInstall,
  packFeature,
  planArchiveInstall,
  planFeatureExport,
  planPortableModules,
} from '../src/backend/modules/portable/index.js';
import {
  applyArchiveUpgrade,
  planArchiveUpgrade,
} from '../src/backend/modules/portable/archive/upgrade.js';
import { applyModuleRecovery, planModuleRecovery } from '../src/backend/modules/recovery.js';
import { publicContract } from '../src/backend/public-contract.js';
import { projectQueries } from '../src/project-queries.js';

const example = fileURLToPath(
  new URL('../../../examples/portable-business-rehearsal/', import.meta.url),
);
const stock = 'src/features/stock';
const billing = 'src/features/billing';
const estimate = billing + '/estimate.ts';
const sku = 'TEST-BOLT';
const sourceFiles = ['stock.resource.ts', 'public.ts', 'README.md'];

async function migrate(root: string) {
  await planBackendMigration(root);
  await runBackendMigrations(root, 'apply');
}

async function copyFeature(root: string, source: string) {
  await cp(join(example, source), join(root, 'src/features', source), { recursive: true });
}

async function contract(root: string, reader: string, editor: string, settings?: string) {
  const compiled = await inspectBackend(root);
  expect(compiled.diagnostics).toEqual([]);
  const model = compiled.model!;
  const registry = pathToFileURL(join(root, 'src/shared/modules/index.ts'));
  if (settings) registry.searchParams.set('runtime', settings);
  const own = settings
    ? ((await import(registry.href)) as Pick<RuntimeBindings, 'modules'>)
    : undefined;
  const app = await createBackendHttpApp(root, model, {
    ...(own?.modules && { modules: own.modules }),
    authenticate: (request) => request.headers.get('x-sample-role'),
    policies: {
      'stock-reader': ({ actor }) => (actor === reader || actor === editor ? {} : false),
      'stock-editor': ({ actor }) => (actor === editor ? {} : false),
      'billing-reader': ({ actor }) => (actor === reader || actor === editor ? {} : false),
      'billing-editor': ({ actor }) => (actor === editor ? {} : false),
    },
  });
  const api = publicContract(model);
  async function request(
    resource: string,
    operation: string,
    role?: string,
    input?: Record<string, unknown>,
  ) {
    const endpoint = api.resources[resource]?.operations[operation];
    if (!endpoint) throw new Error('Missing rehearsal operation.');
    return app.app.request(endpoint.path, {
      method: endpoint.method,
      headers: { 'content-type': 'application/json', ...(role && { 'x-sample-role': role }) },
      ...(input && { body: JSON.stringify(input) }),
    });
  }
  return { api, request, app };
}

async function verify(
  root: string,
  mode: { setup: boolean; stockOnly?: boolean; settings?: 'running' | 'paused' },
) {
  const reader = mode.stockOnly ? 'operator' : 'clerk';
  const editor = mode.stockOnly ? 'supervisor' : 'manager';
  const { api, request, app } = await contract(root, reader, editor, mode.settings);
  try {
    const input = { sku, available: 11 };
    const denied = new Set([401, 403]);
    expect(denied.has((await request('stock', 'list')).status)).toBe(true);
    expect(denied.has((await request('stock', 'create', reader, input)).status)).toBe(true);
    if (mode.setup) expect((await request('stock', 'create', editor, input)).status).toBe(201);
    const result = await request('stock', 'list', reader);
    expect(result.status).toBe(200);
    const readable = await result.text();
    expect(readable).toContain(sku);
    expect(readable).not.toContain('internal_note');
    if (!mode.stockOnly) {
      const invoice = { sku, cents: 475 };
      expect(denied.has((await request('billing', 'create', reader, invoice)).status)).toBe(true);
      if (mode.setup)
        expect((await request('billing', 'create', editor, invoice)).status).toBe(201);
      const bills = await request('billing', 'list', reader);
      expect(bills.status).toBe(200);
      expect(await bills.text()).toContain('475');
    }
    if (mode.settings)
      expect((await app.app.request('/api/_modules/settings/public')).status).toBe(
        mode.settings === 'running' ? 200 : 404,
      );
  } finally {
    await app.close();
  }
  return api.resources['stock'];
}

function testBillingChange(root: string, needsAttention: boolean) {
  const url = pathToFileURL(join(root, estimate)).href;
  const availability = pathToFileURL(join(root, stock, 'public.ts')).href;
  const sample =
    'import { billingEstimate } from ' +
    JSON.stringify(url) +
    '; import { needsPurchase } from ' +
    JSON.stringify(availability) +
    '; process.stdout.write(JSON.stringify(billingEstimate(needsPurchase(11), 475)));';
  const result = spawnSync(
    process.execPath,
    ['--experimental-strip-types', '--input-type=module', '-e', sample],
    {
      cwd: root,
      encoding: 'utf8',
      timeout: 10000,
    },
  );
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toEqual({ cents: 475, needsAttention, currency: 'EUR' });
}

it('reuses a stock contract in billing, preserves local policy, pauses routes and restores the prior release', async () => {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'module-business-')));
  onTestFinished(() => rm(parent, { recursive: true, force: true }));
  const warehouse = join(parent, 'warehouse');
  const consumer = join(parent, 'billing');
  const manual = join(parent, 'manual-billing');
  for (const root of [warehouse, consumer, manual]) {
    await mkdir(root);
    await initializeBackend(root, 'sqlite');
  }
  await copyFeature(warehouse, 'stock');
  for (const root of [consumer, manual]) {
    await copyFeature(root, 'billing');
    const file = join(root, estimate);
    const source = await readFile(file, 'utf8');
    await writeFile(file, source.replace("'USD'", "'EUR'"));
  }
  await migrate(warehouse);
  const expected = await verify(warehouse, { setup: true, stockOnly: true });
  const stockSource = await readFile(join(warehouse, stock, 'public.ts'), 'utf8');
  const patched = stockSource.replace('< 12', '< 10');

  // Baseline: an independent copy, followed by the same local test after a source edit.
  const baselineStart = performance.now();
  await copyFeature(manual, 'stock');
  await migrate(manual);
  expect(await inspectBackendArchitecture(manual, 'typescript')).toMatchObject({ diagnostics: [] });
  expect(await verify(manual, { setup: true })).toEqual(expected);
  await writeFile(join(manual, stock, 'public.ts'), patched);
  testBillingChange(manual, false);
  expect(await verify(manual, { setup: false })).toEqual(expected);
  const baselineMs = performance.now() - baselineStart;

  const archiveStart = performance.now();
  const release = await readFile(join(example, 'release.json'), 'utf8');
  await writeFile(join(warehouse, 'release.json'), release);
  async function ship(version: string) {
    await writeFile(
      join(warehouse, 'release.json'),
      release.replace('"1.0.0"', JSON.stringify(version)),
    );
    const selection = await planFeatureExport(warehouse, stock);
    expect(selection.blockers).toEqual([]);
    const path = 'stock-' + version + '.sjm';
    const packed = await packFeature(warehouse, stock, selection.planId!, 'release.json', path);
    await cp(join(warehouse, path), join(consumer, path));
    return { path, sha256: packed.sha256 };
  }
  const first = await ship('1.0.0');
  const options = { sha256: first.sha256 };
  const preview = await planArchiveInstall(consumer, first.path, options);
  expect(preview.manifest.permissions).toEqual(['stock.read', 'stock.write']);
  for (const target of ['go', 'rust', 'python'] as const) {
    expect(planPortableModules([preview.manifest], [preview.manifest.name], target)).toMatchObject({
      ok: false,
      diagnostics: ['@example/stock does not support ' + target + '.'],
    });
  }
  await applyArchiveInstall(consumer, first.path, preview.planId!, options);
  await migrate(consumer);
  expect(await inspectBackendArchitecture(consumer, 'typescript')).toMatchObject({
    diagnostics: [],
  });
  expect(await verify(consumer, { setup: true })).toEqual(expected);
  testBillingChange(consumer, true);

  await writeFile(join(warehouse, stock, 'public.ts'), patched);
  const patch = await ship('1.0.1');
  const upgradeOptions = { sha256: patch.sha256, migrations: 'block' as const };
  const upgrade = await planArchiveUpgrade(consumer, patch.path, upgradeOptions);
  expect(upgrade.blockers).toEqual([]);
  const applied = await applyArchiveUpgrade(consumer, patch.path, upgrade.planId!, upgradeOptions);
  if (!('recoveryId' in applied) || !applied.recoveryId)
    throw new Error('Expected source recovery ID.');
  testBillingChange(consumer, false);
  expect(await verify(consumer, { setup: false })).toEqual(expected);
  const archiveMs = performance.now() - archiveStart;

  const compact = await projectQueries(consumer, [
    { id: 'modules.inventory', selector: '@example/stock', bytes: 1024 },
  ]);
  if (!('results' in compact)) throw new Error('Expected module query results.');
  const row = compact.results[0]!;
  expect(row, JSON.stringify(row)).toMatchObject({
    ok: true,
    page: { items: [{ installedVersion: '1.0.1' }] },
  });
  const contextBytes = Buffer.byteLength(JSON.stringify(row));
  const directBytes =
    Buffer.byteLength(release) +
    (
      await Promise.all(
        sourceFiles.map(async (file) => (await readFile(join(warehouse, stock, file))).byteLength),
      )
    ).reduce((sum, bytes) => sum + bytes, 0);

  const restore = await planModuleRecovery(consumer, applied.recoveryId);
  expect(restore.blockers).toEqual([]);
  await applyModuleRecovery(consumer, applied.recoveryId, restore.planId!);
  testBillingChange(consumer, true);
  expect(await verify(consumer, { setup: false })).toEqual(expected);

  // Pausing a route uses a bundled module with lifecycle support. Portable stock stays available.
  const settings = await planModules(consumer, 'settings');
  await applyModules(consumer, 'settings', settings.planId);
  await migrate(consumer);
  const pause = await planModuleActivation(consumer, 'settings', 'disable');
  await applyModuleActivation(consumer, 'settings', 'disable', pause.planId);
  expect(await verify(consumer, { setup: false, settings: 'paused' })).toEqual(expected);
  const resume = await planModuleActivation(consumer, 'settings', 'enable');
  await applyModuleActivation(consumer, 'settings', 'enable', resume.planId);
  expect(await verify(consumer, { setup: false, settings: 'running' })).toEqual(expected);
  if (process.env['SRIJIKA_MODULE_REHEARSAL'] === '1') {
    console.log(
      JSON.stringify({
        manual: {
          testedChangeMs: Math.round(baselineMs),
          contextBytes: directBytes,
          estimatedTokens: Math.ceil(directBytes / 4),
        },
        archive: {
          testedChangeMs: Math.round(archiveMs),
          contextBytes,
          estimatedTokens: Math.ceil(contextBytes / 4),
        },
      }),
    );
  }
}, 30000);
