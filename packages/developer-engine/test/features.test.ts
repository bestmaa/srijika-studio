import { randomUUID } from 'node:crypto';
import {
  appendFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { inspectBackend } from '../src/backend/compiler.js';
import { initializeBackend } from '../src/backend/database.js';
import { createBackendHttpApp, loadRuntimeBindings } from '../src/backend/http.js';
import { planBackendMigration, runBackendMigrations } from '../src/backend/migrations.js';
import { applyFeatures, planFeatures } from '../src/backend/modules/features.js';
import { loadProjectImpact } from '../src/backend/context.js';
import { project } from './python-modules.js';

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'restaurant-features-')));
  onTestFinished(async () => {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  });
  await initializeBackend(root, 'sqlite');
  return root;
}

it('previews one dependency-ordered plan, applies only reviewed changes and preserves local edits', async () => {
  const root = await fixture();
  const before = await readdir(root, { recursive: true });
  const names = ['restaurant'];
  const plan = await planFeatures(root, names);
  expect(await readdir(root, { recursive: true })).toEqual(before);
  expect(plan.modules).toEqual([
    'auth',
    'billing',
    'roles',
    'inventory',
    'notifications',
    'payroll',
  ]);
  expect(plan.modules).not.toContain('settings');
  expect(plan.blockers).toEqual([]);
  expect(plan.providers.join(' ')).toContain('useDelivery');
  expect(plan.details.find((item) => item.name === 'payroll')?.permissions).toEqual(['owner']);
  expect(plan.migration?.resources).toEqual(
    expect.arrayContaining(['payroll_records', 'billing_entries']),
  );
  expect(plan.migration?.sql.length).toBeGreaterThan(0);
  await expect(applyFeatures(root, ['billing'], plan.planId!)).rejects.toThrow('Stale');
  await applyFeatures(root, names, plan.planId!);
  const { graph } = await loadProjectImpact(root);
  expect(graph.edges).toContainEqual(
    expect.objectContaining({ from: 'module/billing', to: 'billing_entries' }),
  );
  const local = join(root, 'src/shared/modules/billing/index.ts');
  const repeat = await planFeatures(root, names);
  expect(repeat.files.every((f) => f.status === 'unchanged')).toBe(true);
  await appendFile(local, '\n// Local business rule\n');
  await expect(applyFeatures(root, names, repeat.planId!)).rejects.toThrow('Stale');
  const edited = await planFeatures(root, names);
  expect(edited.files.find((f) => f.path.endsWith('billing/index.ts'))?.edited).toBe(true);
  await applyFeatures(root, names, edited.planId!);
  expect(await readFile(local, 'utf8')).toContain('Local business rule');
}, 30000);

it('supports an independent custom set and blocks collisions across the complete selection', async () => {
  const root = await fixture();
  const names = ['settings', 'inventory', 'settings'];
  const ready = await planFeatures(root, names);
  expect(ready.modules).toEqual(['auth', 'roles', 'inventory', 'settings']);
  expect(ready.planId).toEqual((await planFeatures(root, ['inventory', 'settings'])).planId);
  const local = join(root, 'src/shared/modules/inventory');
  await mkdir(local, { recursive: true });
  await writeFile(join(local, 'index.ts'), 'export const local = true;');
  const blocked = await planFeatures(root, names);
  expect(blocked.planId).toBeNull();
  expect(blocked.blockers.join(' ')).toContain('inventory/index.ts');
  await expect(applyFeatures(root, names, ready.planId!)).rejects.toThrow('blocked');
  expect(await readdir(join(root, 'src/shared/modules'))).toEqual(['inventory']);
  await expect(planFeatures(root, ['other'])).rejects.toThrow('Unknown module');
  await expect(planFeatures(root, [])).rejects.toThrow('Choose');
}, 30000);

it('reports missing bindings and unsupported operations before any native installation', async () => {
  const root = await project();
  const before = await readdir(root, { recursive: true });
  const plan = await planFeatures(root, ['restaurant', 'file-upload']);
  expect(plan.planId).toBeNull();
  const messages = plan.blockers.join(' ');
  for (const reason of ['delivery', 'files', 'billing', 'payroll'])
    expect(messages).toContain(reason);
  expect(await readdir(root, { recursive: true })).toEqual(before);
});

it('protects both local financial tables and supports owner payroll corrections without any external provider', async () => {
  const root = await fixture();
  const names = ['billing', 'payroll'];
  const plan = await planFeatures(root, names);
  expect(plan.modules).toEqual(['auth', 'billing', 'payroll']);
  await applyFeatures(root, names, plan.planId!);
  await planBackendMigration(root);
  await runBackendMigrations(root, 'apply');
  const { model } = await inspectBackend(root);
  const api = await createBackendHttpApp(root, model!, await loadRuntimeBindings(root));
  const send = (op: string, cookie = '', body?: object) =>
    api.app.request('/api/_modules/' + op, {
      method: body ? 'POST' : 'GET',
      headers: { cookie, 'content-type': 'application/json' },
      ...(body && { body: JSON.stringify(body) }),
    });
  const signIn = async (user: { username: string; password: string }) =>
    (await send('auth/sign-in', '', user)).headers.get('set-cookie')!.split(';')[0]!;
  const setup = randomUUID();
  const manager = { username: 'owner', password: randomUUID() };
  const waiter = { username: 'waiter', password: randomUUID() };
  vi.stubEnv('SRIJIKA_INITIAL_OWNER', setup);
  try {
    expect((await send('auth/bootstrap', '', { ...manager, setup })).status).toBe(200);
    const owner = await signIn(manager);
    expect((await send('auth/create', owner, waiter)).status).toBe(200);
    const staff = await signIn(waiter);
    const sale = { ticket: 'A-123', currency: 'INR', amount_minor: 12900 };
    const pay = {
      username: waiter.username,
      period: '2026-01',
      currency: 'INR',
      amount_minor: 3500,
    };
    for (const feature of names) {
      expect((await send(feature + '/list')).status).toBe(401);
      expect((await send(feature + '/list', staff)).status).toBe(403);
    }
    expect((await send('billing/record', staff, sale)).status).toBe(403);
    expect((await send('payroll/save', staff, pay)).status).toBe(403);
    expect((await send('billing/record', owner, { ...sale, amount_minor: 0.5 })).status).toBe(400);
    expect((await send('billing/record', owner, { ...sale, card: 'not accepted' })).status).toBe(
      400,
    );
    expect((await send('billing/record', owner, sale)).status).toBe(200);
    expect((await send('billing/record', owner, sale)).status).toBe(409);
    expect(await (await send('billing/list', owner)).json()).toMatchObject({ data: [sale] });
    expect((await send('payroll/save', owner, { ...pay, period: '2026-13' })).status).toBe(400);
    expect((await send('payroll/save', owner, pay)).status).toBe(200);
    expect((await send('payroll/save', owner, { ...pay, amount_minor: 4900 })).status).toBe(200);
    expect(await (await send('payroll/list', owner)).json()).toMatchObject({
      data: [{ amount_minor: 4900 }],
    });
  } finally {
    await api.close();
  }
}, 30000);
