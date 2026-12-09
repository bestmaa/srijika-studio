import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import {
  type ServiceWorkspace,
  addServiceDashboard,
  checkServiceWorkspace,
  createServiceWorkspace,
  serviceWorkspaceAt,
} from '../src/backend/workspace.js';

const roots: string[] = [];
async function destination() {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'srijika-workspace-')));
  roots.push(parent);
  return join(parent, 'shop');
}
afterEach(async () => {
  for (const dir of roots.splice(0)) await rm(dir, { recursive: true, force: true });
});

it('scaffolds independent API and frontend targets against one public client', async () => {
  const root = await destination();
  await createServiceWorkspace(root, 'postgres', ['admin', 'storefront', 'seller']);
  const found = await serviceWorkspaceAt(join(root, 'apps/seller/app'));
  expect(found?.workspace.apps.map((a) => [a.id, a.mount])).toEqual([
    ['api', '/api'],
    ['admin', '/admin'],
    ['storefront', '/'],
    ['seller', '/seller'],
  ]);
  expect((await checkServiceWorkspace(root)).diagnostics).toEqual([]);
  expect(
    JSON.parse(await readFile(join(root, 'apps/api/srijika.database.json'), 'utf8')) as unknown,
  ).toEqual({ version: 1, driver: 'postgres' });
  expect(await readFile(join(root, 'packages/api-client/client.mjs'), 'utf8')).toContain(
    'createClient',
  );
  await writeFile(join(root, 'apps/seller/app/page.jsx'), "import x from '../../api/private';\n");
  await expect(checkServiceWorkspace(root)).rejects.toThrow('workspace package');
});

it('adds a dashboard to a local API without replacing source or existing destinations', async () => {
  const root = await destination();
  await createServiceWorkspace(root, 'pglite', []);
  const file = join(root, 'apps/api/src/features/orders/orders.resource.ts');
  const original = await readFile(file, 'utf8');
  expect((await addServiceDashboard(root, 'buyer')).apps).toHaveLength(2);
  expect(await readFile(file, 'utf8')).toBe(original);
  await expect(addServiceDashboard(root, 'buyer')).rejects.toThrow('duplicate');
  await mkdir(join(root, 'apps/sales'));
  await expect(addServiceDashboard(root, 'sales')).rejects.toThrow('already exists');
  await expect(createServiceWorkspace(root, 'postgres', [])).rejects.toThrow('already exists');
  const manifest = join(root, 'srijika.workspace.json');
  const w = JSON.parse(await readFile(manifest, 'utf8')) as ServiceWorkspace;
  w.apps[1]!.mount = '/api';
  await writeFile(manifest, JSON.stringify(w));
  await expect(serviceWorkspaceAt(root)).rejects.toThrow('conflicting');
});
