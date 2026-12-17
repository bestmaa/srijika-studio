import { rename, writeFile, unlink } from 'node:fs/promises';
import type { BackendTarget } from './binding-plan.js';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import {
  configFile,
  databaseDriver,
  openLocalDatabase,
  openServerDatabase,
  type SqlConnection,
} from './database.js';
import { readMigrations, type HistoryRow, type Migration } from './migrations.js';
import { openSqlitePromotionSource } from './sqlite-promotion.js';

const historySql = 'SELECT id, checksum FROM srijika_meta.migrations ORDER BY id';
const tableSql =
  "SELECT tablename AS name FROM pg_catalog.pg_tables WHERE schemaname='srijika_data' ORDER BY tablename";
function countSql(name: string) {
  return 'SELECT count(*)::text AS count FROM srijika_data."' + name.replaceAll('"', '""') + '"';
}

async function verifyRuntimeTarget(migration: SqlConnection, runtimeUrl: string) {
  // Transaction advisory locks are local to a database, including behind pooled connection URLs.
  const key = randomBytes(8).readBigInt64BE().toString();
  await migration.query('SELECT pg_advisory_xact_lock($1::bigint)', [key]);
  const runtime = await openServerDatabase(runtimeUrl);
  try {
    const { rows } = await runtime.query<{ acquired: boolean }>(
      'SELECT pg_try_advisory_xact_lock($1::bigint) AS acquired',
      [key],
    );
    if (rows[0]?.acquired !== false)
      throw new Error(
        'The destination and runtime URLs must connect to the same PostgreSQL database.',
      );
  } finally {
    await runtime.close();
  }
}

interface PromotionOptions {
  target?: BackendTarget;
  dryRun?: boolean;
  review?: string;
}

async function promotionId(
  remote: SqlConnection,
  url: string,
  runtimeUrl: string,
  target: BackendTarget,
  migrations: Migration[],
  source: string,
) {
  const database = await remote.query(
    'SELECT current_database() AS name, oid::text AS id FROM pg_database WHERE datname=current_database()',
  );
  const history = migrations.map((m) => [m.id, m.checksum, m.sqlite?.checksum]);
  return createHash('sha256')
    .update(
      JSON.stringify([
        'sqlite-postgres-v1',
        target,
        database.rows,
        url,
        runtimeUrl,
        history,
        source,
      ]),
    )
    .digest('hex');
}

export async function promoteLocalDatabase(
  root: string,
  destinationUrl?: string,
  options: PromotionOptions = {},
) {
  const { target = 'typescript', dryRun = false, review } = options;
  if (target === 'python') throw new Error('Choose typescript, rust or go for promotion.');
  if (dryRun && review !== undefined) throw new Error('Choose --dry-run or --review separately.');
  if (target !== 'typescript' && !dryRun && !review)
    throw new Error('Preview the transfer with --dry-run and apply with --review <reviewId>.');
  const driver = await databaseDriver(root);
  if (driver !== 'sqlite' && (target !== 'typescript' || dryRun || review !== undefined))
    throw new Error('Reviewed transfers require a SQLite source.');
  const runtimeUrl = process.env['DATABASE_URL'] || destinationUrl;
  if (!runtimeUrl)
    throw new Error('Set DATABASE_URL for the runtime before transferring local data.');
  const url = destinationUrl || process.env['MIGRATION_DATABASE_URL'] || runtimeUrl;
  if (driver === 'postgres')
    throw new Error('Select a local PGlite or SQLite project to transfer.');
  const fs = await SrijikaProjectFileSystem.open(root);
  const original = (await fs.readText(configFile, 4096)).source;
  const migrations = await readMigrations(root);
  if (!migrations.length) throw new Error('Plan and apply the local migrations first.');
  const expected = migrations.map(({ id, checksum }) => ({ id, checksum }));
  const source =
    driver === 'sqlite'
      ? await openSqlitePromotionSource(root, migrations, target)
      : await openPglitePromotionSource(root, expected);
  try {
    const remote = await openServerDatabase(url);
    const pending = fs.resolve(configFile + '.' + randomUUID() + '.tmp');
    let committed = false;
    try {
      await remote.query('BEGIN');
      await remote.query("SELECT pg_advisory_xact_lock(hashtext('srijika.backend.migrations'))");
      if (runtimeUrl !== url) await verifyRuntimeTarget(remote, runtimeUrl);
      const occupied = await remote.query(
        "SELECT 1 FROM pg_namespace WHERE nspname IN ('srijika_data','srijika_meta')",
      );
      if (occupied.rows.length)
        throw new Error(
          'The destination already contains managed schemas. Choose a clean database.',
        );
      if (source.fingerprint && (dryRun || review !== undefined)) {
        const reviewId = await promotionId(
          remote,
          url,
          runtimeUrl,
          target,
          migrations,
          await source.fingerprint(),
        );
        if (dryRun) {
          await remote.query('ROLLBACK');
          return {
            driver: 'sqlite',
            destination: 'postgres',
            target,
            rows: Object.fromEntries(source.counts),
            migrations: expected.length,
            reviewId,
          };
        }
        if (review !== reviewId)
          throw new Error('Transfer review is stale. Repeat --dry-run and review the changes.');
      }
      await source.restore(remote);
      const restored = (await remote.query<HistoryRow>(historySql)).rows;
      if (JSON.stringify(restored) !== JSON.stringify(expected))
        throw new Error('Restored migration history differs.');
      for (const [name, count] of source.counts) {
        if ((await remote.query<{ count: string }>(countSql(name))).rows[0]?.count !== count)
          throw new Error('Restored row count differs for ' + name + '.');
      }
      if ((await fs.readText(configFile, 4096)).source !== original)
        throw new Error('The database selection changed during transfer.');
      await writeFile(pending, JSON.stringify({ version: 1, driver: 'postgres' }, null, 2) + '\n', {
        flag: 'wx',
      });
      await remote.query('COMMIT');
      committed = true;
      await rename(pending, fs.resolve(configFile));
      return {
        driver: 'postgres',
        rows: Object.fromEntries(source.counts),
        migrations: expected.length,
      };
    } catch (e) {
      if (!committed) await remote.query('ROLLBACK').catch(() => undefined);
      throw transferError(e, committed);
    } finally {
      try {
        await unlink(pending).catch(() => undefined);
      } finally {
        await remote.close();
      }
    }
  } finally {
    await source.close();
  }
}

async function openPglitePromotionSource(
  root: string,
  expected: Pick<Migration, 'id' | 'checksum'>[],
) {
  const local = await openLocalDatabase(root);
  try {
    const history = (await local.db.query<HistoryRow>(historySql)).rows;
    if (JSON.stringify(history) !== JSON.stringify(expected))
      throw new Error(
        'Apply outstanding local migrations and resolve any history conflict before transfer.',
      );
    const names = (await local.db.query<{ name: string }>(tableSql)).rows.map((row) => row.name);
    const counts = new Map<string, string>();
    for (const name of names)
      counts.set(name, (await local.db.query<{ count: string }>(countSql(name))).rows[0]!.count);
    const { pgDump } = await import('@electric-sql/pglite-tools/pg_dump');
    const dump = await pgDump({
      pg: local.db,
      args: ['--schema=srijika_data', '--schema=srijika_meta', '--no-owner', '--no-privileges'],
    });
    return {
      counts,
      fingerprint: undefined,
      async restore(remote: SqlConnection) {
        await remote.script(await dump.text());
      },
      close: local.close,
    };
  } catch (error) {
    await local.close();
    throw error;
  }
}

// Keep connection details and source row values out of diagnostics.
function transferError(e: unknown, committed: boolean): Error {
  if (committed)
    return new Error(
      'PostgreSQL was verified and committed. Finish cutover by setting driver to postgres in ' +
        configFile +
        '.',
    );
  if (
    e instanceof Error &&
    /^(The destination|Restored |Transfer review |The database selection)/u.test(e.message)
  )
    return e;
  return new Error(
    'PostgreSQL could not complete the transfer. Check destination privileges and version compatibility.',
  );
}
