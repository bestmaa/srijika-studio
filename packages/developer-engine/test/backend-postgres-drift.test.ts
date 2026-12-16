import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { openServerDatabase, type SqlConnection } from '../src/backend/database.js';
import { assertPostgresSchema } from '../src/backend/postgres-drift.js';
import { constraint, planDatabase, type DatabaseSchema } from '../src/backend/postgres-plan.js';

const id = { type: 'uuid', primary: true } as const;
const schema: DatabaseSchema = {
  customers: { id, code: { type: 'text', unique: true }, alias: { type: 'text', unique: true } },
  orders: {
    id,
    code: { type: 'text', unique: true, references: 'customers.code' },
    buyer: { type: 'uuid', references: 'customers.id' },
    amount: { type: 'integer', required: true },
    paid: { type: 'boolean' },
    placed: { type: 'timestamp' },
  },
};
const unique = constraint('uq', 'orders', 'code');
const foreign = constraint('fk', 'orders', 'code');
const alter = 'ALTER TABLE srijika_data.orders ';
const changeForeign =
  alter +
  'DROP CONSTRAINT ' +
  foreign +
  ', ADD CONSTRAINT ' +
  foreign +
  ' FOREIGN KEY (code) REFERENCES ';

it('skips absent resources and rejects malformed declarations without printing their names', async () => {
  const unused = vi.fn(() => Promise.reject(new Error('unexpected query')));
  const db: SqlConnection = { query: unused, script: unused, close: unused };
  await assertPostgresSchema(db, {});
  await expect(assertPostgresSchema(db, { 'invalid\nname': { id } })).rejects.toThrow(
    /^Schema drift at srijika_data\. Review/,
  );
  await expect(
    assertPostgresSchema(db, { orders: { id, 'private value': { type: 'text' } } }),
  ).rejects.toThrow(/^Schema drift at orders\. Review/);
  await expect(assertPostgresSchema(db, { orders: {} })).rejects.toThrow(
    /^Schema drift at orders\./,
  );
  expect(unused).not.toHaveBeenCalled();
});

it('redacts a failed catalog query', async () => {
  const failed = vi.fn(() => Promise.reject(new Error('private connection details')));
  const db: SqlConnection = { query: failed, script: failed, close: failed };
  await expect(assertPostgresSchema(db, schema)).rejects.toThrow(
    /^PostgreSQL metadata verification failed\. Check database access\.$/,
  );
});

const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];
const exec = promisify(execFile);
describe.skipIf(!bin)('PostgreSQL metadata checks', () => {
  let db: SqlConnection;

  beforeAll(async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'srijika-drift-')));
    const data = join(root, 'pg');
    const ctl = join(bin!, 'pg_ctl');
    async function release() {
      try {
        await db?.close();
      } finally {
        if (existsSync(join(data, 'postmaster.pid'))) await exec(ctl, ['-D', data, '-w', 'stop']);
        await rm(root, { recursive: true, force: true });
      }
    }
    try {
      await exec(join(bin!, 'initdb'), [
        '-D',
        data,
        '-U',
        'postgres',
        '-A',
        'trust',
        '--no-locale',
      ]);
      await exec(ctl, [
        '-D',
        data,
        '-l',
        join(root, 'pg.log'),
        '-o',
        "-c listen_addresses='' -k .",
        '-w',
        'start',
      ]);
      db = await openServerDatabase(
        'postgresql://postgres@/postgres?host=' + encodeURIComponent(data),
      );
      await db.script('CREATE SCHEMA srijika_data');
      for (const sql of planDatabase({}, schema).sql) await db.query(sql);
      await db.script(
        [
          'CREATE ROLE reader',
          'GRANT USAGE ON SCHEMA srijika_data TO reader',
          'GRANT SELECT ON srijika_data.orders, srijika_data.customers TO reader',
          'CREATE TABLE srijika_data.unrelated (id integer)',
          'CREATE INDEX custom_index ON srijika_data.orders (paid,placed)',
          alter + 'ADD CONSTRAINT custom_amount CHECK (amount > 0)',
          alter + 'ADD CONSTRAINT custom_unique UNIQUE (placed)',
          'CREATE TABLE public.customers (code text UNIQUE)',
          alter + 'ALTER COLUMN amount SET DEFAULT 1',
          'INSERT INTO srijika_data.orders DEFAULT VALUES',
        ].join(';\n'),
      );
      return release;
    } catch (error) {
      await release();
      throw error;
    }
  }, 30000);

  async function inspect(change?: string) {
    await db.query(change ? 'BEGIN' : 'BEGIN READ ONLY');
    try {
      if (change) await db.script(change);
      await db.query('SET LOCAL ROLE reader');
      await assertPostgresSchema(db, schema);
    } finally {
      await db.query('ROLLBACK');
    }
  }

  it('uses one read-only catalog query and leaves unrelated tables and custom indexes alone', async () => {
    const query = vi.spyOn(db, 'query');
    try {
      await inspect();
      expect(query.mock.calls.map(([sql]) => sql.split(' ')[0])).toEqual([
        'BEGIN',
        'SET',
        'SELECT',
        'ROLLBACK',
      ]);
      expect(query.mock.calls[2]?.[0]).not.toMatch(/FROM\s+"?srijika_data\b/i);
      expect(await db.query('SELECT 1 FROM srijika_data.orders')).toMatchObject({
        rows: [{ '?column?': 1 }],
      });
      expect(
        (await db.query("SELECT to_regclass('srijika_data.custom_index') IS NOT NULL AS present"))
          .rows,
      ).toEqual([{ present: true }]);
    } finally {
      query.mockRestore();
    }
  });

  it.each(['unique', 'references'] as const)(
    'detects a stale managed %s constraint',
    async (property) => {
      const current = structuredClone(schema);
      delete current['orders']!['code']![property];
      await expect(assertPostgresSchema(db, current)).rejects.toThrow(
        /^Schema drift at orders\.code\./,
      );
    },
  );

  it.each([
    ['missing table', 'DROP TABLE srijika_data.orders'],
    ['missing column', alter + 'DROP COLUMN paid'],
    ['added column', alter + 'ADD COLUMN "untracked private name" boolean'],
    ['wrong data type', alter + 'ALTER COLUMN amount TYPE bigint'],
    ['timestamp precision', alter + 'ALTER COLUMN placed TYPE timestamptz(0)'],
    ['weaker nullability', alter + 'ALTER COLUMN amount DROP NOT NULL'],
    ['missing select privilege', 'REVOKE SELECT ON srijika_data.orders FROM reader'],
    ['missing primary', alter + 'DROP CONSTRAINT orders_pkey'],
    ['composite primary', alter + 'DROP CONSTRAINT orders_pkey, ADD PRIMARY KEY(id,amount)'],
    [
      'shadowed UUID default',
      [
        'CREATE SCHEMA shadow',
        'GRANT USAGE ON SCHEMA shadow TO reader',
        'SET LOCAL search_path = shadow, pg_catalog',
        "CREATE FUNCTION shadow.gen_random_uuid() RETURNS uuid LANGUAGE sql AS 'SELECT NULL::uuid'",
        alter + 'ALTER COLUMN id SET DEFAULT shadow.gen_random_uuid()',
      ].join('; '),
    ],
    ['missing default', alter + 'ALTER COLUMN id DROP DEFAULT'],
    [
      'replaced default',
      alter + "ALTER COLUMN id SET DEFAULT '11111111-2222-3333-4444-555555555555'::uuid",
    ],
    ['renamed unique', alter + 'RENAME CONSTRAINT ' + unique + ' TO other_unique'],
    [
      'unique on another column',
      alter + 'DROP CONSTRAINT ' + unique + ', ADD CONSTRAINT ' + unique + ' UNIQUE(amount)',
    ],
    [
      'standalone index',
      alter +
        'DROP CONSTRAINT ' +
        unique +
        '; CREATE UNIQUE INDEX ' +
        unique +
        ' ON srijika_data.orders(code)',
    ],
    ['missing foreign key', alter + 'DROP CONSTRAINT ' + foreign],
    ['renamed foreign key', alter + 'RENAME CONSTRAINT ' + foreign + ' TO other_reference'],
    ['wrong reference', changeForeign + 'srijika_data.customers(alias)'],
    ['wrong target schema', changeForeign + 'public.customers(code)'],
    ['unvalidated reference', changeForeign + 'srijika_data.customers(code) NOT VALID'],
    ['different delete action', changeForeign + 'srijika_data.customers(code) ON DELETE CASCADE'],
    ['different timing', changeForeign + 'srijika_data.customers(code) DEFERRABLE'],
  ])('detects %s without exposing database values', async (_label, sql) => {
    await expect(inspect(sql)).rejects.toThrow(
      /^Schema drift at orders(?:\.[a-z]+)?\. Review the database and migration history before repairing it\.$/,
    );
  });
});
