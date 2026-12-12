import { mkdtemp, writeFile, access, mkdir, realpath, rm, appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { it, expect } from 'vitest';
import {
  applyBackendSetup,
  verifyBackendSetup,
  inspectBackendSetup,
} from '../src/backend/setup.js';
import {
  initializeBackend,
  openBackendDatabase,
  type DatabaseDriver,
} from '../src/backend/database.js';
import { planBackendMigration } from '../src/backend/migrations.js';
import { createBackendHttpApp } from '../src/backend/http.js';
import { inspectBackend } from '../src/backend/compiler.js';

async function resource(driver: DatabaseDriver) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'setup-')));
  await initializeBackend(root, driver);
  await mkdir(join(root, 'src/features/orders'));
  await writeFile(
    join(root, 'src/features/orders/orders.resource.ts'),
    "export default {id:'orders',fields:{id:{type:'uuid',primary:true},note:{type:'text',writable:true}},operations:{list:{policy:'staff'}}};",
  );
  return root;
}
const drivers: DatabaseDriver[] = ['sqlite', 'pglite'];
if (process.env['SRIJIKA_SETUP_TEST_POSTGRES'] === '1') drivers.push('postgres');
it.each(drivers)(
  'reviews, applies, serves and rechecks Orders on %s',
  async (driver) => {
    const root = await resource(driver);
    try {
      await expect(verifyBackendSetup(root)).rejects.toThrow('Missing migration plan');
      const plan = await inspectBackendSetup(root);
      expect(plan.driver).toBe(driver);
      expect(plan.sql).toMatch(/CREATE TABLE/);
      expect(JSON.stringify(plan)).not.toMatch(/postgresql:|DATABASE_URL/);
      await expect(access(join(root, 'migrations'))).rejects.toThrow();
      const first = await applyBackendSetup(root, plan.planId);
      expect(first.applied).toEqual(['000001']);
      await expect(applyBackendSetup(root, plan.planId)).rejects.toThrow('Stale');
      const next = await inspectBackendSetup(root);
      expect(next.id).toBeNull();
      expect(await applyBackendSetup(root, next.planId)).toEqual(first);
      const api = await createBackendHttpApp(root, (await inspectBackend(root)).model!, {
        authenticate: () => true,
        policies: { staff: () => ({}) },
      });
      try {
        const res = await api.app.request('/api/orders');
        expect(res.status).toBe(200);
        expect(await res.json()).toMatchObject({ data: [] });
      } finally {
        await api.close();
      }
      if (driver === 'sqlite') {
        const db = await openBackendDatabase(root, 'migration');
        try {
          await db.query('ALTER TABLE srijika_data_orders RENAME COLUMN note TO legacy');
        } finally {
          await db.close();
        }
        await expect(verifyBackendSetup(root)).rejects.toThrow('Schema drift');
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
  90000,
);

it('rejects edited SQL and keeps a failed apply pending', async () => {
  const root = await resource('sqlite');
  try {
    await planBackendMigration(root);
    await expect(verifyBackendSetup(root)).rejects.toThrow('Unapplied');
    const old = await inspectBackendSetup(root);
    await appendFile(join(root, 'migrations/srijika/000001/sqlite.sql'), 'INVALID STATEMENT;');
    await expect(applyBackendSetup(root, old.planId)).rejects.toThrow('Stale');
    await expect(
      applyBackendSetup(root, (await inspectBackendSetup(root)).planId),
    ).rejects.toThrow();
    await expect(verifyBackendSetup(root)).rejects.toThrow('Unapplied');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
