import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import {
  databaseDriver,
  initializeBackend,
  openBackendDatabase,
  openServerDatabase,
} from '../src/backend/database.js';
import { planBackendMigration, runBackendMigrations } from '../src/backend/migrations.js';
import { promoteLocalDatabase } from '../src/backend/promote.js';

async function seedLocal(root: string) {
  await initializeBackend(root, 'pglite');
  for (const [id, field] of [
    ['customers', "name:{type:'text'}"],
    ['orders', "customer:{type:'uuid',references:'customers.id'},note:{type:'text'}"],
  ] as const) {
    const dir = join(root, 'src/features', id);
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, id + '.resource.ts'),
      "export default {id:'" +
        id +
        "',fields:{id:{type:'uuid',primary:true}," +
        field +
        '},operations:{}};',
    );
  }
  await planBackendMigration(root);
  await runBackendMigrations(root, 'apply');
  const db = await openBackendDatabase(root, 'runtime');
  try {
    const result = await db.query<{ id: string }>(
      "INSERT INTO srijika_data.customers(name) VALUES ('River Market') RETURNING id",
    );
    const customer = result.rows[0]!.id;
    const note = "Keep 'quoted'\nand Unicode ₹";
    const order = await db.query<{ id: string }>(
      'INSERT INTO srijika_data.orders(customer,note) VALUES ($1,$2) RETURNING id',
      [customer, note],
    );
    return { id: order.rows[0]!.id, customer, note };
  } finally {
    await db.close();
  }
}

it('persists local rows and rejects a second process owner', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'srijika-local-')));
  try {
    const row = await seedLocal(root);
    const db = await openBackendDatabase(root, 'runtime');
    try {
      await expect(openBackendDatabase(root, 'runtime')).rejects.toThrow('in use');
      expect((await db.query('SELECT id,customer,note FROM srijika_data.orders')).rows).toEqual([
        row,
      ]);
    } finally {
      await db.close();
    }
    await expect(initializeBackend(root, 'postgres')).rejects.toThrow('already configured');
    expect((await runBackendMigrations(root, 'inspect')).applied).toEqual(['000001']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30000);

const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];
it.skipIf(!bin)(
  'transfers related records and history to PostgreSQL before selecting it',
  async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'srijika-cutover-')));
    const data = join(root, 'target');
    const url = 'postgresql://postgres@/postgres?host=' + encodeURIComponent(root);
    let started = false;
    try {
      const row = await seedLocal(root);
      execFileSync(join(bin!, 'initdb'), [
        '-D',
        data,
        '-U',
        'postgres',
        '-A',
        'trust',
        '--no-locale',
      ]);
      execFileSync(join(bin!, 'pg_ctl'), [
        '-D',
        data,
        '-l',
        join(root, 'pg.log'),
        '-o',
        '-k ' + root + " -c listen_addresses=''",
        '-w',
        'start',
      ]);
      started = true;
      const db = await openServerDatabase(url);
      try {
        await db.query('CREATE SCHEMA srijika_data');
        await expect(promoteLocalDatabase(root, url)).rejects.toThrow('clean database');
        expect(await databaseDriver(root)).toBe('pglite');
        await db.query('DROP SCHEMA srijika_data');
        expect((await promoteLocalDatabase(root, url)).rows).toEqual({
          customers: '1',
          orders: '1',
        });
        expect(await databaseDriver(root)).toBe('postgres');
        expect((await db.query('SELECT id,customer,note FROM srijika_data.orders')).rows).toEqual([
          row,
        ]);
        expect((await runBackendMigrations(root, 'inspect', url)).pending).toEqual([]);
        await expect(db.query('DELETE FROM srijika_data.customers')).rejects.toThrow();
      } finally {
        await db.close();
      }
    } finally {
      if (started) execFileSync(join(bin!, 'pg_ctl'), ['-D', data, '-w', 'stop']);
      await rm(root, { recursive: true, force: true });
    }
  },
  45000,
);
