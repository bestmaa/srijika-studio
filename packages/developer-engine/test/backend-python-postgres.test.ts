import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { Client } from 'pg';
import { expect, it, onTestFinished } from 'vitest';
import {
  planBackendMigration,
  runBackendMigrations,
  verifyBackendRuntime,
} from '../src/backend/migrations.js';
import { discoverBackendDatabase } from '../src/backend/postgres-discovery.js';
import { applyBackendGeneration, planBackendGeneration } from '../src/backend/generation.js';
import { pythonGenerator } from '../src/backend/python-generator.js';
import { pythonOrdersSource } from './python-orders.js';
import { withPostgres } from './rust-postgres.js';

const run = promisify(execFile);
const python = process.env['SRIJIKA_TEST_PYTHON'] ?? '';
const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'] ?? '';
const script = fileURLToPath(new URL('./python-postgres.py', import.meta.url));
const existing = 'f924439b-a09e-4f44-a7a0-aa8770c5c34f';

async function beforeSwitch(admin: Client, root: string, runtime: string) {
  await admin.query(`
    CREATE UNIQUE INDEX order_note ON srijika_data.orders(note);
    INSERT INTO srijika_data.orders (id, note, internal_note) VALUES ('${existing}', 'first', 'hidden');
    CREATE SCHEMA legacy;
    CREATE TABLE legacy."Sale %s" ("Order ID" uuid PRIMARY KEY, "Note" text, "Private" text);
    INSERT INTO legacy."Sale %s" VALUES ('${existing}', 'mapped', 'hidden');
    CREATE TABLE legacy.lines (id uuid, seq bigint, PRIMARY KEY(id,seq));
    INSERT INTO legacy.lines VALUES ('${existing}', 1);
    CREATE TABLE legacy.attachments (id uuid PRIMARY KEY, bytes bytea);
    INSERT INTO legacy.attachments VALUES ('${existing}', NULL);
    GRANT SELECT ON legacy.lines, legacy.attachments TO orders_runtime;
    GRANT USAGE ON SCHEMA srijika_meta, srijika_data, legacy TO orders_runtime;
    GRANT SELECT ON srijika_meta.migrations, legacy."Sale %s" TO orders_runtime;
    GRANT SELECT, INSERT, UPDATE, DELETE ON srijika_data.orders TO orders_runtime;
  `);
  const resource = {
    schema: 'legacy',
    table: 'Sale %s',
    resource: 'old_orders',
    fields: { id: 'Order ID', note: 'Note', internal: 'Private' },
    expose: ['note'],
  };
  const lines = {
    schema: 'legacy',
    table: 'lines',
    resource: 'lines',
    fields: { id: 'id', seq: 'seq' },
  };
  const attachments = {
    schema: 'legacy',
    table: 'attachments',
    resource: 'attachments',
    fields: { id: 'id', bytes: 'bytes' },
    expose: ['bytes'],
  };
  const options = { schemas: ['legacy'], map: 'mapping.json' };
  await writeFile(
    join(root, options.map),
    JSON.stringify({ version: 1, resources: [resource, lines, attachments] }),
  );
  const { reviewId } = await discoverBackendDatabase(root, options, runtime);
  if (!reviewId) throw new Error('Expected a reviewed catalog mapping.');
  await discoverBackendDatabase(root, { ...options, adopt: reviewId }, runtime);
  return reviewId;
}

async function snapshot(admin: Client) {
  const sources = [
    'SELECT * FROM srijika_data.orders ORDER BY id',
    'SELECT * FROM legacy."Sale %s" ORDER BY "Order ID"',
    'SELECT id, checksum FROM srijika_meta.migrations ORDER BY id',
    `SELECT oid, pg_get_constraintdef(oid) AS rule FROM pg_constraint
      WHERE connamespace IN ('srijika_data'::regnamespace, 'legacy'::regnamespace) ORDER BY oid`,
    `SELECT indexdef FROM pg_indexes WHERE schemaname IN ('srijika_data','legacy') ORDER BY indexdef`,
  ];
  const results: unknown[] = [];
  for (const sql of sources) results.push((await admin.query(sql)).rows);
  return results;
}

it.runIf(python && bin)(
  'switches a populated TypeScript schema to a Python provider with restricted PostgreSQL grants',
  async () => {
    const root = await pythonOrdersSource();
    const accounts = join(root, 'src', 'features', 'accounts');
    await mkdir(accounts);
    const hidden = {
      id: 'accounts',
      fields: {
        id: { type: 'uuid', primary: true },
        credential: { type: 'text', private: true, unique: true },
        order_id: { type: 'uuid', private: true, references: 'orders.id' },
      },
      operations: {},
    };
    await writeFile(
      join(accounts, 'accounts.resource.py'),
      "RESOURCE = r'''" + JSON.stringify(hidden) + "'''\n",
    );
    const plan = await planBackendGeneration(root, pythonGenerator);
    await applyBackendGeneration(root, plan.planId, pythonGenerator);
    const output = join(root, plan.directory);
    const work = await mkdtemp(join(tmpdir(), 'py-pg-'));
    onTestFinished(() => rm(work, { recursive: true, force: true }));
    await withPostgres(work, bin, async ({ admin, url, runtime }) => {
      const bindings = join(root, 'srijika.bindings.json');
      const pythonBindings = join(work, 'python.bindings.json');
      await rename(bindings, pythonBindings);
      const previous = join(root, 'src/features/orders/operations/cancel/cancel.action.ts');
      await writeFile(previous, 'export default () => ({ note: "Cancelled" });\n');
      await planBackendMigration(root, { target: 'typescript' });
      await runBackendMigrations(root, 'apply', url);
      const review = await beforeSwitch(admin, root, runtime);
      const before = await snapshot(admin);
      await rm(previous);
      await rename(pythonBindings, bindings);
      expect(await planBackendMigration(root, { target: 'python', dryRun: true })).toMatchObject({
        id: null,
        sql: '',
      });
      await admin.query('GRANT SELECT ON srijika_data.accounts TO orders_runtime');
      await verifyBackendRuntime(root, 'python', runtime);
      await admin.query('REVOKE SELECT ON srijika_data.accounts FROM orders_runtime');
      const launch = async (mode: string) => {
        const { stdout, stderr } = await run(
          python,
          [
            '-I',
            '-B',
            '-W',
            'error',
            '-c',
            'import sys, runpy; sys.path[:0]=sys.argv[3:5]; runpy.run_path(sys.argv[5], run_name="__main__")',
            mode,
            review,
            output,
            join(root, 'src'),
            script,
          ],
          { cwd: root, env: { PATH: process.env['PATH'], DATABASE_URL: runtime }, timeout: 20000 },
        );
        expect(stdout.trim()).toBe('verified');
        expect(stderr).toBe('');
      };
      await launch('live');
      await admin.query('REVOKE SELECT ON srijika_data.orders FROM orders_runtime');
      await launch('schema');
      await admin.query('GRANT SELECT ON srijika_data.orders TO orders_runtime');
      expect(await planBackendMigration(root, { target: 'python', dryRun: true })).toMatchObject({
        id: null,
        sql: '',
      });
      await discoverBackendDatabase(root, { verify: true }, runtime);
      await admin.query('REVOKE INSERT, UPDATE, DELETE ON srijika_data.orders FROM orders_runtime');
      await launch('readonly');
      expect(await snapshot(admin)).toEqual(before);
      await admin.query('GRANT CREATE ON SCHEMA srijika_data TO orders_runtime');
      await launch('unsafe');
      await admin.query('REVOKE CREATE ON SCHEMA srijika_data FROM orders_runtime');
      await admin.query('ALTER TABLE legacy."Sale %s" ADD COLUMN unrelated text');
      await launch('mapping');
      await admin.query('ALTER TABLE srijika_data.accounts ADD COLUMN extra text');
      await launch('schema');
      await admin.query('ALTER TABLE srijika_data.accounts DROP COLUMN extra');
      await admin.query('ALTER TABLE srijika_data.orders ALTER COLUMN note DROP NOT NULL');
      await launch('schema');
      await admin.query('ALTER TABLE srijika_data.orders ALTER COLUMN note SET NOT NULL');
      await admin.query("UPDATE srijika_meta.migrations SET checksum = repeat('0', 64)");
      await launch('history');
    });
  },
  60000,
);
