import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { access, mkdtemp, appendFile, link, readFile, rename, rm, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, vi, onTestFinished } from 'vitest';
import { databaseDriver, openSqliteDatabase } from '../src/backend/database.js';
import { exportBackend } from '../src/backend/export.js';
import { planBackendMigration } from '../src/backend/migrations.js';
import { promoteLocalDatabase } from '../src/backend/promote.js';
import { localProject, python } from './python-sqlite.js';
import { withPostgres } from './rust-postgres.js';

const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];
const target = 'python';
const input = {
  note: "Lunch 'n' tea",
  paid: false,
  amount: 1250,
  placed: '2026-08-08T13:15:01.123+05:30',
};

it.runIf(python)(
  'reopens SQLite with the generated Python service without any database driver package',
  async () => {
    const { root, orders, invoke } = await localProject();
    const created = await orders.create({ input });
    const id = created.data.id;
    expect(created.data).toEqual({ ...input, id, placed: '2026-08-08T07:45:01.123Z' });
    expect(await orders.read({ id })).toEqual(created);
    expect(await invoke({ rollback: id })).toBe(true);
    expect(await orders.read({ id })).toEqual(created);
    expect(
      await invoke({ method: 'POST', path: '/api/orders', headers: {}, body: input }),
    ).toHaveProperty('status', 403);
    await expect(orders.update({ id, input: { note: 'bad\0text' } })).rejects.toMatchObject({
      status: 400,
    });
    const changed = await orders.update({ id, input: { amount: null } });
    expect(changed.data).toEqual({ ...created.data, amount: null });
    expect((await orders.list()).data).toEqual([changed.data]);
    const cancelled = await orders.cancel({ id, input: { reason: 'duplicate' } });
    expect(cancelled.data).toEqual({ ...changed.data, note: 'Cancelled' });
    expect(await orders.read({ id })).toEqual(cancelled);
    await orders.delete({ id });
    await expect(orders.read({ id })).rejects.toMatchObject({ status: 404 });
    await expect(promoteLocalDatabase(root, undefined, { target })).rejects.toThrow('--dry-run');
  },
  60000,
);

it.runIf(python)(
  'refuses the wrong owner, paths, missing selection, schema drift and history changes',
  async () => {
    const { root, orders } = await localProject();
    const local = join(root, '.srijika/local-db');
    const lock = join(local, 'owner.lock');
    const file = join(local, 'data.sqlite');
    const held = await openSqliteDatabase(root);
    try {
      await expect(orders.list()).rejects.toThrow('Local database in use');
      await access(lock);
    } finally {
      await held.close();
    }
    const config = join(root, 'srijika.database.json');
    await rename(config, config + '.bak');
    await expect(orders.list()).rejects.toThrow('regular, unlinked');
    await rename(config + '.bak', config);
    await link(file, file + '.link');
    await expect(orders.list()).rejects.toThrow('regular, unlinked');
    await rm(file + '.link');
    if (process.platform !== 'win32') {
      await symlink(config, file + '-wal');
      await expect(orders.list()).rejects.toThrow('regular, unlinked');
      await rm(file + '-wal');
    }
    await expect(orders.list()).resolves.toHaveProperty('data', []);
    const db = await openSqliteDatabase(root);
    try {
      await db.query('ALTER TABLE srijika_data_orders ADD COLUMN extra TEXT');
    } finally {
      await db.close();
    }
    await expect(orders.list()).rejects.toThrow('HistoryError');
    const restore = await openSqliteDatabase(root);
    try {
      await restore.query('ALTER TABLE srijika_data_orders DROP COLUMN extra');
    } finally {
      await restore.close();
    }
    await expect(orders.list()).resolves.toHaveProperty('data', []);
    await appendFile(join(root, 'migrations/srijika/000001/sqlite.sql'), '-- changed\n');
    await expect(orders.list()).rejects.toThrow('HistoryError');
    await expect(access(lock)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await databaseDriver(root)).toBe('sqlite');
  },
  60000,
);

async function tempCluster() {
  const folder = await mkdtemp(join(tmpdir(), 'pg-'));
  onTestFinished(() => rm(folder, { recursive: true, force: true }));
  return folder;
}

it.runIf(python && bin)(
  'requires a fresh transfer review and keeps the same client, accounts, totals, foreign keys and source snapshot',
  async () => {
    await withPostgres(await tempCluster(), bin!, async ({ admin, url, runtime }) => {
      vi.stubEnv('DATABASE_URL', runtime);
      try {
        const { root, orders, revision } = await localProject(runtime);
        const preview = async () => {
          const result = await promoteLocalDatabase(root, url, { target, dryRun: true });
          if (!('reviewId' in result) || !result.reviewId)
            throw new Error('Missing transfer review.');
          expect(result.rows).toEqual({ orders: '1', accounts: '1', entries: '1' });
          return result.reviewId;
        };
        const apply = (review: string) => promoteLocalDatabase(root, url, { target, review });
        const {
          data: { id },
        } = await orders.create({ input });
        const db = await openSqliteDatabase(root);
        const account = randomUUID(),
          entry = randomUUID();
        try {
          await db.query(
            'INSERT INTO srijika_data_accounts (id, username, password_hash, active, owner) VALUES ($1, $2, $3, $4, $5)',
            [account, 'owner', 'fixture digest', 1, 1],
          );
          await db.query(
            'INSERT INTO srijika_data_entries (id, order_id, account_id, cents) VALUES ($1, $2, $3, $4)',
            [entry, id, account, input.amount],
          );
          await db.query('UPDATE srijika_data_orders SET placed = $1 WHERE id = $2', [
            '2026-08-08T07:45:01.123456Z',
            id,
          ]);
          await db.query('ALTER TABLE srijika_data_entries ADD COLUMN unexpected TEXT');
        } finally {
          await db.close();
        }
        await expect(preview()).rejects.toThrow('columns differ');
        const repaired = await openSqliteDatabase(root);
        try {
          await repaired.query('ALTER TABLE srijika_data_entries DROP COLUMN unexpected');
        } finally {
          await repaired.close();
        }

        await admin.query(
          'CREATE SCHEMA srijika_data; CREATE TABLE srijika_data.existing(value int); INSERT INTO srijika_data.existing VALUES (71)',
        );
        await expect(preview()).rejects.toThrow('clean database');
        expect((await admin.query('SELECT value FROM srijika_data.existing')).rows).toEqual([
          { value: 71 },
        ]);
        await admin.query('ALTER SCHEMA srijika_data RENAME TO existing_data');
        await expect(orders.delete({ id })).rejects.toMatchObject({ status: 409 });
        const old = await preview();
        const updated = await orders.update({ id, input: { note: 'Edited locally' } });
        await expect(apply(old)).rejects.toThrow('review is stale');
        const review = await preview();
        const path = join(root, '.srijika/local-db/data.sqlite');
        const snapshot = await readFile(path);
        await admin.query(`
        CREATE FUNCTION interrupt_copy() RETURNS event_trigger LANGUAGE plpgsql AS $$
          BEGIN RAISE EXCEPTION 'Interrupted fixture'; END;
        $$;
        CREATE EVENT TRIGGER stop_copy ON ddl_command_end WHEN TAG IN ('CREATE TABLE')
          EXECUTE FUNCTION interrupt_copy();
      `);
        try {
          await expect(apply(review)).rejects.toThrow('could not complete');
        } finally {
          await admin.query('DROP EVENT TRIGGER stop_copy');
        }
        expect(
          (
            await admin.query(
              "SELECT nspname FROM pg_namespace WHERE nspname IN ('srijika_data', 'srijika_meta')",
            )
          ).rows,
        ).toEqual([]);
        expect(await databaseDriver(root)).toBe('sqlite');
        expect(await orders.read({ id })).toEqual(updated);
        expect((await readFile(path)).equals(snapshot)).toBe(true);
        expect(await apply(await preview())).toMatchObject({ driver: 'postgres', migrations: 1 });
        expect(await databaseDriver(root)).toBe('postgres');
        await admin.query(`
        GRANT USAGE ON SCHEMA srijika_data,srijika_meta TO orders_runtime;
        GRANT SELECT ON srijika_meta.migrations TO orders_runtime;
        GRANT SELECT,INSERT,UPDATE,DELETE ON srijika_data.orders TO orders_runtime;
      `);
        const records = await admin.query(`
        SELECT a.id, a.owner, a.active, a.username, a.password_hash, o.id AS order_id,
               e.id AS entry, e.cents, o.amount
        FROM srijika_data.entries e JOIN srijika_data.accounts a ON e.account_id=a.id
        JOIN srijika_data.orders o ON e.order_id=o.id
      `);
        expect(records.rows).toEqual([
          {
            id: account,
            owner: true,
            active: true,
            username: 'owner',
            password_hash: 'fixture digest',
            order_id: id,
            entry,
            cents: 1250,
            amount: 1250,
          },
        ]);
        expect((await planBackendMigration(root, { target, dryRun: true })).id).toBeNull();
        expect((await exportBackend(root, undefined, { target })).revision).toBe(revision);
        expect(await orders.read({ id })).toEqual(updated);
        expect((await orders.update({ id, input: { paid: true } })).data).toEqual({
          ...updated.data,
          paid: true,
        });
        await expect(orders.delete({ id })).rejects.toMatchObject({ status: 409 });
        expect(
          (
            await admin.query(
              "SELECT to_char(placed, 'US') AS fraction FROM srijika_data.orders WHERE id = $1",
              [id],
            )
          ).rows,
        ).toEqual([{ fraction: '123456' }]);
        expect((await readFile(path)).equals(snapshot)).toBe(true);
        await expect(preview()).rejects.toThrow('SQLite source');
      } finally {
        vi.unstubAllEnvs();
      }
    });
  },
  90000,
);
