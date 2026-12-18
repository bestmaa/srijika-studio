import { execFileSync } from 'node:child_process';
import { appendFile, mkdtemp, mkdir, readFile, writeFile, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import {
  databaseDriver,
  initializeBackend,
  openBackendDatabase,
  openServerDatabase,
  openLocalDatabase,
  type DatabaseDriver,
} from '../src/backend/database.js';
import {
  planBackendMigration,
  readMigrations,
  runBackendMigrations,
} from '../src/backend/migrations.js';
import { openSqlitePromotionSource } from '../src/backend/sqlite-promotion.js';
import { promoteLocalDatabase } from '../src/backend/promote.js';

async function seedLocal(root: string, driver: DatabaseDriver = 'pglite') {
  await initializeBackend(root, driver);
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
    const prefix = driver === 'sqlite' ? 'srijika_data_' : 'srijika_data.';
    const result = await db.query<{ id: string }>(
      'INSERT INTO ' + prefix + "customers(name) VALUES ('River Market') RETURNING id",
    );
    const customer = result.rows[0]!.id;
    const note = "Keep 'quoted'\nand Unicode ₹";
    const order = await db.query<{ id: string }>(
      'INSERT INTO ' + prefix + 'orders(customer,note) VALUES ($1,$2) RETURNING id',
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

it.each([
  ['invalid boolean', 'id TEXT PRIMARY KEY, ready INTEGER', 2, 'Invalid SQLite boolean'],
  ['column type', 'id TEXT PRIMARY KEY, ready TEXT', '1', 'columns differ'],
  ['nullable column', 'id TEXT PRIMARY KEY, ready INTEGER NOT NULL', 1, 'columns differ'],
  ['missing primary key', 'id TEXT NOT NULL, ready INTEGER', 0, 'columns differ'],
] as const)(
  'blocks transfer before connecting to PostgreSQL for %s',
  async (_case, columns, value, error) => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'sqlite-transfer-')));
    try {
      await initializeBackend(root, 'sqlite');
      const dir = join(root, 'src/features/orders');
      await mkdir(dir, { recursive: true });
      await writeFile(
        join(dir, 'orders.resource.ts'),
        "export default {id:'orders',fields:{id:{type:'uuid',primary:true},ready:{type:'boolean'}},operations:{}};",
      );
      await planBackendMigration(root);
      await runBackendMigrations(root, 'apply');
      const db = await openBackendDatabase(root, 'runtime');
      try {
        await db.query('DROP TABLE srijika_data_orders');
        await db.query('CREATE TABLE srijika_data_orders (' + columns + ') STRICT');
        await db.query('INSERT INTO srijika_data_orders (id,ready) VALUES ($1,$2)', [
          '10000000-0000-4000-8000-000000000001',
          value,
        ]);
      } finally {
        await db.close();
      }
      const source = openSqlitePromotionSource(root, await readMigrations(root), 'typescript');
      await expect(source.then((s) => s.close())).rejects.toThrow(error);
      expect(await databaseDriver(root)).toBe('sqlite');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];
it.skipIf(!bin).each(['pglite', 'sqlite'] as const)(
  'transfers related %s records and history to PostgreSQL before selecting it',
  async (driver) => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'srijika-cutover-')));
    const data = join(root, 'target');
    const url = 'postgresql://postgres@/postgres?host=' + encodeURIComponent(root);
    let started = false;
    try {
      const row = await seedLocal(root, driver);
      const otherRows: { id: string; customer: string | null; note: string }[] = [];
      if (driver === 'sqlite') {
        const needed = join(root, 'src/features/orders/orders.resource.ts');
        await writeFile(
          needed,
          (await readFile(needed, 'utf8')).replace(
            "note:{type:'text'}",
            "note:{type:'text'},ready:{type:'boolean'}",
          ),
        );
        await planBackendMigration(root);
        const base = join(root, 'migrations/srijika/000002');
        const retained = '10000000-0000-4000-8000-000000000001';
        const removed = '10000000-0000-4000-8000-000000000002';
        for (const [filename, orders] of [
          ['up.sql', 'srijika_data.orders'],
          ['sqlite.sql', 'srijika_data_orders'],
        ]) {
          await appendFile(
            join(base, filename!),
            'INSERT INTO ' +
              orders +
              "(id,note) VALUES ('" +
              retained +
              "','seed'),('" +
              removed +
              "','obsolete');\n",
          );
        }
        await runBackendMigrations(root, 'apply');
        const updated = await openBackendDatabase(root, 'runtime');
        try {
          await updated.query('UPDATE srijika_data_orders SET note = $1 WHERE id = $2', [
            'updated in SQLite',
            retained,
          ]);
          await updated.query('DELETE FROM srijika_data_orders WHERE id = $1', [removed]);
        } finally {
          await updated.close();
        }
        otherRows.push({ id: retained, customer: null, note: 'updated in SQLite' });

        const local = await openBackendDatabase(root, 'runtime');
        try {
          // This represents data imported by a separate SQLite client.
          await local.query(
            "UPDATE srijika_data_orders SET note = CAST(X'410042' AS TEXT) WHERE id = $1",
            [row.id],
          );
        } finally {
          await local.close();
        }
        await expect(promoteLocalDatabase(root, url)).rejects.toThrow('contains a NUL character');
        expect(await databaseDriver(root)).toBe('sqlite');
        const corrected = await openBackendDatabase(root, 'runtime');
        try {
          await corrected.query('UPDATE srijika_data_orders SET note = $1 WHERE id = $2', [
            row.note,
            row.id,
          ]);
        } finally {
          await corrected.close();
        }
      }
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
        expect(await databaseDriver(root)).toBe(driver);
        await db.query('DROP SCHEMA srijika_data');
        await db.query('CREATE DATABASE other_store');
        await db.query('CREATE ROLE storefront LOGIN');
        vi.stubEnv('MIGRATION_DATABASE_URL', url);
        vi.stubEnv('DATABASE_URL', url.replace('/postgres?', '/other_store?'));
        await expect(promoteLocalDatabase(root)).rejects.toThrow('same PostgreSQL database');
        expect(await databaseDriver(root)).toBe(driver);
        expect((await db.query("SELECT to_regnamespace('srijika_data') AS restored")).rows).toEqual(
          [{ restored: null }],
        );
        vi.stubEnv('DATABASE_URL', undefined);
        await expect(promoteLocalDatabase(root)).rejects.toThrow('DATABASE_URL');
        expect(await databaseDriver(root)).toBe(driver);
        vi.stubEnv('DATABASE_URL', url.replace('postgres@', 'storefront@'));
        expect((await promoteLocalDatabase(root)).rows).toEqual({
          customers: '1',
          orders: String(1 + otherRows.length),
        });
        expect(await databaseDriver(root)).toBe('postgres');
        await expect(openLocalDatabase(root)).rejects.toThrow('driver changed');
        expect((await db.query('SELECT id,customer,note FROM srijika_data.orders')).rows).toEqual(
          expect.arrayContaining([row, ...otherRows]),
        );
        await db.query('GRANT USAGE ON SCHEMA srijika_data TO storefront');
        await db.query('GRANT SELECT ON ALL TABLES IN SCHEMA srijika_data TO storefront');
        const runtime = await openBackendDatabase(root, 'runtime');
        try {
          expect(
            (await runtime.query('SELECT id,customer,note FROM srijika_data.orders')).rows,
          ).toEqual(expect.arrayContaining([row, ...otherRows]));
        } finally {
          await runtime.close();
        }
        expect((await runBackendMigrations(root, 'inspect', url)).pending).toEqual([]);
        await expect(db.query('DELETE FROM srijika_data.customers')).rejects.toThrow();
      } finally {
        vi.unstubAllEnvs();
        await db.close();
      }
    } finally {
      if (started) execFileSync(join(bin!, 'pg_ctl'), ['-D', data, '-w', 'stop']);
      await rm(root, { recursive: true, force: true });
    }
  },
  45000,
);
