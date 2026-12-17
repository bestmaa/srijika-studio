import { cp, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool, type Client } from 'pg';
import { expect, it, onTestFinished, vi } from 'vitest';
import { inspectBackend } from '../src/backend/compiler.js';
import { initializeBackend } from '../src/backend/database.js';
import {
  planBackendMigration,
  runBackendMigrations,
  verifyBackendRuntime,
} from '../src/backend/migrations.js';
import { withPostgres } from './rust-postgres.js';

const pilot = fileURLToPath(new URL('../../../examples/restaurant-pilot', import.meta.url));
const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];

it('limits restaurant writes to the three public commands and their inputs', async () => {
  const { model, diagnostics } = await inspectBackend(pilot);
  expect(diagnostics).toEqual([]);
  const inputs: Record<string, string[]> = {
    meals: [],
    tabs: ['meal_id', 'quantity', 'request_key'],
    preparations: ['tab_id'],
    receipts: ['tab_id'],
    movements: [],
  };
  expect(model?.resources.map((r) => r.id).sort()).toEqual(Object.keys(inputs).sort());
  for (const resource of model!.resources) {
    const writable = Object.entries(resource.fields).filter(([, f]) => f.writable);
    expect(writable.map(([key]) => key).sort()).toEqual(inputs[resource.id]);
    expect(writable.every(([, f]) => f.required)).toBe(true);
    const policies = Object.entries(resource.operations).map(([name, op]) => [name, op.policy]);
    expect(Object.fromEntries(policies)).toEqual({
      list: 'reader',
      read: 'reader',
      ...(writable.length && { create: 'editor' }),
    });
  }
});

const place = `INSERT INTO srijika_data.tabs (request_key, meal_id, quantity)
  SELECT $1, id, $2 FROM srijika_data.meals RETURNING *`;
const prep = 'INSERT INTO srijika_data.preparations (tab_id) VALUES ($1) RETURNING *';
const pay = 'INSERT INTO srijika_data.receipts (tab_id) VALUES ($1) RETURNING *';

async function access(pool: Pool) {
  const denied = [
    'UPDATE srijika_data.meals SET stock = 0',
    'INSERT INTO srijika_data.movements DEFAULT VALUES',
    "UPDATE srijika_data.tabs SET state = 'paid'",
    'INSERT INTO srijika_data.receipts (total_cents) VALUES (1)',
    'DELETE FROM srijika_data.preparations',
  ];
  for (const statement of denied)
    await expect(pool.query(statement)).rejects.toMatchObject({ code: '42501' });
  for (const args of [
    ['', 1],
    ['zero', 0],
    ['negative', -1],
    ['overflow', 2147483647],
  ]) {
    await expect(pool.query(place, args)).rejects.toMatchObject({ code: '23514' });
  }
}

async function placeAndPrepare(pool: Pool, key: string) {
  const result = await pool.query<{ id: string }>(place, [key, 16]);
  const tab = result.rows[0]!;
  expect(tab).toMatchObject({ state: 'placed', total_cents: 20000 });
  await expect(pool.query(pay, [tab.id])).rejects.toMatchObject({ code: '23514' });
  expect((await pool.query(prep, [tab.id])).rows).toMatchObject([{ state: 'ready' }]);
  return tab.id;
}

async function settle(pool: Pool, admin: Client) {
  const tabs = [await placeAndPrepare(pool, 'first'), await placeAndPrepare(pool, 'second')];
  await admin.query('BEGIN');
  await admin.query('SELECT id FROM srijika_data.meals FOR UPDATE');
  const outcomes = Promise.allSettled(tabs.map((id) => pool.query(pay, [id])));
  try {
    await vi.waitFor(
      async () => {
        await admin.query('SELECT pg_stat_clear_snapshot()');
        const locks = await admin.query(`SELECT pid FROM pg_stat_activity
        WHERE usename = 'orders_runtime' AND wait_event_type = 'Lock'`);
        expect(locks.rowCount).toBe(2);
      },
      { timeout: 5000 },
    );
  } finally {
    await admin.query('ROLLBACK');
  }
  const results = await outcomes;
  expect(results.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
  expect(results.find((item) => item.status === 'rejected')).toMatchObject({
    reason: { code: '23514' },
  });
}

async function reconcile(pool: Pool) {
  const result = await pool.query(`SELECT t.state, r.total_cents, m.delta, dish.stock
    FROM srijika_data.tabs t JOIN srijika_data.meals dish ON dish.id = t.meal_id
    LEFT JOIN srijika_data.receipts r ON t.id = r.tab_id
    LEFT JOIN srijika_data.movements m ON t.id = m.tab_id AND t.meal_id = m.meal_id
    ORDER BY t.state`);
  expect(result.rows).toEqual([
    { state: 'paid', total_cents: 20000, delta: -16, stock: 8 },
    { state: 'ready', total_cents: null, delta: null, stock: 8 },
  ]);
}

it.runIf(bin)(
  'debits the last available stock once under competing payments',
  async () => {
    const work = await realpath(await mkdtemp(join(tmpdir(), 'sj-meals-')));
    onTestFinished(() => rm(work, { recursive: true, force: true }));
    const api = join(work, 'api');
    await cp(join(pilot, 'src/features'), join(api, 'src/features'), { recursive: true });
    await initializeBackend(api, 'postgres');
    await planBackendMigration(api);
    await withPostgres(work, bin!, async ({ admin, url, runtime }) => {
      await runBackendMigrations(api, 'apply', url);
      await admin.query(`GRANT USAGE ON SCHEMA srijika_data, srijika_meta TO orders_runtime;
      GRANT SELECT ON srijika_meta.migrations TO orders_runtime;
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA srijika_data TO orders_runtime;`);
      await admin.query(await readFile(join(pilot, 'workflow.sql'), 'utf8'));
      await verifyBackendRuntime(api, 'typescript', runtime);
      const pool = new Pool({ connectionString: runtime, max: 2, statement_timeout: 10000 });
      try {
        await access(pool);
        await settle(pool, admin);
        await reconcile(pool);
      } finally {
        await pool.end();
      }
    });
  },
  30000,
);
