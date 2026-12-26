import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { initializeBackend } from '@srijika/developer-engine';
import { runSrijikaCli } from '../src/cli.js';
import { writePortableExamples } from './guide-modules.mts';

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'sj-module-')));
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  onTestFinished(async () => {
    log.mockRestore();
    await rm(root, { recursive: true, force: true });
  });
  async function run(code: number, ...args: string[]) {
    log.mockClear();
    const result = await runSrijikaCli(['module', ...args, '--project', root, '--json']);
    expect(log).toHaveBeenCalledTimes(1);
    const text = String(log.mock.lastCall?.[0]);
    expect(result, text).toBe(code);
    return JSON.parse(text) as {
      planId?: string;
      error?: string;
      modules?: unknown[];
      sha256?: string;
    };
  }
  return { root, run, log };
}

it('shares module help with global usage and checks the documented offline examples', async () => {
  const { root, run, log } = await fixture();
  expect(await runSrijikaCli(['module', '--help'])).toBe(0);
  const help = String(log.mock.lastCall?.[0]);
  expect(help).toContain('srijika module validate');
  expect(help).toContain('srijika module impact');
  expect(await runSrijikaCli(['help'])).toBe(0);
  expect(String(log.mock.lastCall?.[0])).toContain(help);

  await writePortableExamples(root);
  expect(await run(0, 'validate', 'ledger.json')).toMatchObject({
    ok: true,
    manifest: { name: '@shop/ledger' },
  });
  const plan = ['plan', 'catalog.json', '--target', 'go'];
  expect(await run(0, ...plan, '--bindings', 'builtin,files')).toEqual({
    ok: true,
    target: 'go',
    modules: ['@shop/ledger', 'invoices'],
    diagnostics: [],
  });
  expect(await run(1, ...plan, '--bindings', 'builtin')).toMatchObject({
    ok: false,
    modules: [],
    diagnostics: ['@shop/ledger requires the files binding on go.'],
  });
  expect((await readdir(root)).sort()).toEqual(['catalog.json', 'ledger.json']);
});

it('returns one JSON error for malformed inputs and ambiguous or unsafe flags', async () => {
  const { root, run } = await fixture();
  await writeFile(join(root, 'broken.json'), '{"private":"hidden"');
  await writeFile(join(root, 'catalog.json'), '{"manifests":[],"roots":[],"extra":true}');
  await writeFile(join(root, 'large.json'), ' '.repeat(1024 * 1024 + 1));
  for (const args of [
    ['validate', 'broken.json'],
    ['validate', 'large.json'],
    ['validate', '../ledger.json'],
    ['validate', join(root, 'broken.json')],
    ['validate', 'ledger.json', '--app', 'api'],
    ['plan', 'catalog.json', '--target', 'go'],
    ['plan', 'catalog.json'],
    ['status', 'settings'],
    ['status', '--project', root],
    ['install', 'restaurant'],
    ['install', 'settings', 'audit'],
    ['install', 'settings', '--plan-id', 'first', '--plan-id', 'second'],
    ['disable', 'settings', '--plan-id', 'review', '--dry-run'],
    ['enable', 'settings', '--ui', 'dashboard'],
    ['impact', 'remove', 'settings', '--plan-id', 'review'],
    ['eject', 'settings', '--apply'],
  ]) {
    const error = await run(1, ...args);
    expect(error).toMatchObject({ ok: false });
    expect(error.error).toBeTypeOf('string');
    expect(error.error).not.toContain('hidden');
  }
});

it('previews by default, applies only a matching review and reports the resulting route state', async () => {
  const { root, run } = await fixture();
  await initializeBackend(root, 'sqlite');
  const preview = await run(0, 'install', 'settings');
  expect(preview).toMatchObject({ applied: false, modules: ['auth', 'roles', 'settings'] });
  expect(preview.planId).toMatch(/^[a-f0-9]{64}$/);
  expect(await run(0, 'status')).toMatchObject({ modules: [], files: [] });
  expect(await run(0, 'install', 'settings', '--plan-id', preview.planId!)).toMatchObject({
    applied: true,
  });
  const plan = await run(0, 'disable', 'settings', '--dry-run');
  expect(plan).toMatchObject({ applied: false, enabled: false, changed: true });
  expect(await run(1, 'enable', 'settings', '--plan-id', plan.planId!)).toMatchObject({
    ok: false,
  });
  expect((await run(0, 'status')).modules).toContainEqual(
    expect.objectContaining({ name: 'settings', enabled: true }),
  );
  expect(await run(0, 'disable', 'settings', '--plan-id', plan.planId!)).toMatchObject({
    applied: true,
  });
  expect((await run(0, 'status')).modules).toContainEqual(
    expect.objectContaining({ name: 'settings', enabled: false }),
  );
  expect(await run(1, 'disable', 'auth')).toMatchObject({ ok: false });
}, 30000);

it('prints only metadata and rechecks the reviewed feature before export', async () => {
  const { root, run, log } = await fixture();
  const feature = 'src/features/orders';
  await writeFile(join(root, 'srijika.config.json'), '{}');
  await mkdir(join(root, feature), { recursive: true });
  const path = feature + '/View.tsx';
  await writeFile(join(root, path), 'export const internalValue = 1;');
  const preview = await run(0, 'extract', feature);
  expect(preview).toMatchObject({ reviewed: false, feature, files: [{ path, kind: 'ui' }] });
  expect(preview.planId).toMatch(/^[0-9a-f]{64}$/);
  const approved = ['extract', feature, '--plan-id', preview.planId!];
  expect(await run(0, ...approved)).toMatchObject({ ...preview, reviewed: true });
  expect(String(log.mock.lastCall?.[0])).not.toContain('internalValue');
  await writeFile(join(root, path), 'export const internalValue = 2;');
  expect((await run(1, ...approved)).error).toMatch(/stale/);
  await run(1, 'extract', feature, '--app', 'api');
  await run(1, 'extract');
  await run(1, 'extract', '../private');
});

it('packs a reviewed feature and installs it offline with separate approval', async () => {
  const { root, run } = await fixture();
  const feature = 'src/features/orders',
    file = feature + '/Orders.ui.tsx';
  const release = {
    name: 'orders',
    version: '1.0.0',
    targets: [{ target: 'typescript', requires: [] }],
    dependencies: [],
    permissions: ['orders.read'],
    setup: [],
    notices: ['Example notice'],
  };
  await writeFile(join(root, 'srijika.config.json'), '{}');
  await mkdir(join(root, feature), { recursive: true });
  await writeFile(join(root, file), 'export const Orders = 1;');
  await writeFile(join(root, 'release.json'), JSON.stringify(release));
  const { planId } = await run(0, 'extract', feature);
  const pack = ['pack', feature, '--release', 'release.json', '--out', 'orders.sjm'];
  await run(1, ...pack);
  const packed = await run(0, ...pack, '--plan-id', planId!);
  expect(packed).toMatchObject({ path: 'orders.sjm' });
  expect(packed.sha256).toMatch(/^[a-f0-9]{64}$/);
  const install = ['install', 'orders.sjm'];
  expect(await run(1, ...install)).toMatchObject({ applied: false });
  await rm(join(root, feature), { recursive: true });
  const preview = await run(0, ...install, '--dry-run');
  expect(preview).toMatchObject({
    applied: false,
    manifest: { permissions: release.permissions },
    notices: release.notices,
  });
  await run(1, ...install, '--plan-id', planId!);
  await run(1, ...install, '--plan-id', preview.planId!, '--dry-run');
  expect(await run(0, ...install, '--plan-id', preview.planId!)).toMatchObject({ applied: true });
  expect(await run(0, ...install)).toMatchObject({ unchanged: true });
});
