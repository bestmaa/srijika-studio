import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, open, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { databaseDriver, openBackendDatabase, type SqlConnection } from './database.js';
import { planSqlite } from './sqlite-plan.js';
import { sqliteTable } from './sqlite.js';
import type { BackendTarget } from './binding-plan.js';
import { inspectBackendIR } from './ir.js';
import { assertExternalOwners } from './postgres-baseline.js';
import { assertPostgresSchema } from './postgres-drift.js';
import { checkReview, HistoryError, recordedHistory, reviewPending } from './postgres-history.js';
import {
  databaseSchema,
  planDatabase,
  sameDatabaseSchema,
  type DatabaseSchema,
} from './postgres-plan.js';

export interface Migration {
  id: string;
  schema: DatabaseSchema;
  sql: string;
  checksum: string;
  sqlite?: { sql: string; checksum: string };
}

export async function readMigrations(root: string): Promise<Migration[]> {
  const fs = await SrijikaProjectFileSystem.open(root);
  const entries = await fs.readDirectory('migrations/srijika', { allowMissing: true });
  const migrations: Migration[] = [];
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
    if (e.name.startsWith('.pending-')) continue;
    if (!e.isDirectory() || !/^\d{6}$/u.test(e.name) || Number(e.name) !== migrations.length + 1) {
      throw new Error('Expected consecutively numbered migration directories.');
    }
    const dir = 'migrations/srijika/' + e.name;
    const { source: json } = await fs.readText(dir + '/schema.json', 2 * 1024 * 1024);
    const { source: sql } = await fs.readText(dir + '/up.sql', 2 * 1024 * 1024);
    const schema = JSON.parse(json) as DatabaseSchema;
    const checksum = createHash('sha256').update(json).update('\0').update(sql).digest('hex');
    const sqlitePath = dir + '/sqlite.sql';
    const sqlite = (await fs.isRegularFile(sqlitePath))
      ? (await fs.readText(sqlitePath, 2 * 1024 * 1024)).source
      : undefined;
    migrations.push({
      id: e.name,
      schema,
      sql,
      checksum,
      ...(sqlite !== undefined && {
        sqlite: {
          sql: sqlite,
          checksum: createHash('sha256').update(checksum).update('\0').update(sqlite).digest('hex'),
        },
      }),
    });
  }
  return migrations;
}

interface MigrationOptions {
  rename?: string;
  dryRun?: boolean;
  target?: BackendTarget;
}

async function compiledSchema(root: string, target: BackendTarget = 'typescript') {
  const { ir, diagnostics } = await inspectBackendIR(root, target);
  if (!ir)
    throw new Error(diagnostics.map((d) => d.file + ':' + d.line + ' ' + d.message).join('\n'));
  return databaseSchema(ir);
}

export async function planBackendMigration(root: string, options: MigrationOptions = {}) {
  const fs = await SrijikaProjectFileSystem.open(root);
  if (options.dryRun) return prepareMigration(fs, options);
  const path = fs.resolve('.srijika-migration-plan.lock');
  const lock = await open(path, 'wx', 0o600).catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST')
      throw new Error(
        'Migration planner is locked. Check .srijika-migration-plan.lock before retrying.',
      );
    throw error;
  });
  try {
    await lock.writeFile(String(process.pid) + '\n');
    return await prepareMigration(fs, options);
  } finally {
    const owner = await lock.stat();
    await lock.close();
    const live = await fs.inspectRegularFile(path);
    if (owner.ino === live.ino && owner.dev === live.dev) await unlink(path);
  }
}

export async function migrationPreview(
  fs: SrijikaProjectFileSystem,
  schema: DatabaseSchema,
  options: MigrationOptions = {},
) {
  const migrations = await readMigrations(fs.root);
  const previous = migrations.at(-1)?.schema ?? {};
  await assertExternalOwners(fs, [...Object.keys(previous), ...Object.keys(schema)]);
  const { sql, warnings } = planDatabase(previous, schema, options.rename);
  const sqlite = (await databaseDriver(fs.root)) === 'sqlite';
  if (sqlite) requireSqliteHistory(migrations);
  const sqliteStatements = sqlite ? planSqlite(previous, schema, options.rename) : [];
  const id = String(migrations.length + 1).padStart(6, '0');
  const script = serializeSql(sql);
  const statements = sqlite ? sqliteStatements : sql;
  const summary = {
    id: sql.length ? id : null,
    warnings,
    sql: sql.length ? serializeSql(statements) : '',
  };
  return { migrations, statements, summary, script, sqlite, id };
}

async function prepareMigration(fs: SrijikaProjectFileSystem, options: MigrationOptions) {
  const schema = await compiledSchema(fs.root, options.target);
  const { summary, script, sqlite, id } = await migrationPreview(fs, schema, options);
  if (summary.id && !options.dryRun) {
    for (const dir of ['migrations', 'migrations/srijika']) {
      try {
        await mkdir(fs.resolve(dir));
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
      }
      await fs.inspectDirectory(dir);
    }
    const parent = fs.resolve('migrations/srijika');
    const tmp = await mkdtemp(join(parent, '.pending-'));
    try {
      await writeFile(join(tmp, 'up.sql'), script, { flag: 'wx' });
      if (sqlite) await writeFile(join(tmp, 'sqlite.sql'), summary.sql, { flag: 'wx' });
      await writeFile(join(tmp, 'schema.json'), JSON.stringify(schema, null, 2) + '\n', {
        flag: 'wx',
      });
      await rename(tmp, join(parent, id));
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  }
  return summary;
}

export async function verifyBackendRuntime(
  root: string,
  target: BackendTarget = 'typescript',
  connectionString?: string,
) {
  return verifyRuntimeSchema(root, await compiledSchema(root, target), connectionString);
}

export async function verifyRuntimeSchema(
  root: string,
  schema: DatabaseSchema,
  connectionString?: string,
) {
  if (!connectionString && (await databaseDriver(root)) !== 'postgres')
    throw new Error('Runtime migration verification requires PostgreSQL.');
  const migrations = await readMigrations(root);
  if (!sameDatabaseSchema(migrations.at(-1)?.schema ?? {}, schema))
    throw new HistoryError(
      'Schema drift against the last migration. Plan the current declarations before serving.',
    );
  await assertExternalOwners(await SrijikaProjectFileSystem.open(root), Object.keys(schema));
  const db = await openBackendDatabase(root, 'runtime', connectionString);
  try {
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const recorded = await recordedHistory(db, migrations);
    if (recorded.length !== migrations.length)
      throw new HistoryError(
        'Unapplied migrations: ' +
          migrations
            .slice(recorded.length)
            .map((m) => m.id)
            .join(', ') +
          '.',
      );
    await assertPostgresSchema(db, schema);
    await db.query('COMMIT');
    return { verified: true, applied: recorded.map((m) => m.id) };
  } catch (error) {
    await db.query('ROLLBACK').catch(() => undefined);
    if (error instanceof HistoryError || isDrift(error)) throw error;
    throw runtimeFailure(error);
  } finally {
    await db.close();
  }
}

function runtimeFailure(error: unknown) {
  return new Error(
    'Runtime verification failed' +
      databaseCode(error) +
      '. Check DATABASE_URL and read access to srijika_meta.migrations and srijika_data.',
  );
}

function isDrift(error: unknown) {
  return error instanceof Error && error.message.startsWith('Schema drift at ');
}

interface MigrationStatus {
  applied: string[];
  pending: string[];
  reviewId?: string;
}

export async function runBackendMigrations(
  root: string,
  mode: 'inspect' | 'apply',
  connectionString?: string,
  options: { review?: string } = {},
): Promise<MigrationStatus> {
  const postgres = !!connectionString || (await databaseDriver(root)) === 'postgres';
  if (options.review !== undefined && (!postgres || mode !== 'apply'))
    throw new Error('Use --review only for PostgreSQL apply.');
  const migrations = await readMigrations(root);
  if (postgres && mode === 'apply')
    await assertExternalOwners(
      await SrijikaProjectFileSystem.open(root),
      Object.keys(migrations.at(-1)?.schema ?? {}),
    );
  const client = await openBackendDatabase(root, 'migration', connectionString);
  try {
    if (client.dialect === 'sqlite') return await runSqliteMigrations(client, mode, migrations);
    await client.query(
      mode === 'inspect' && postgres ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN',
    );
    if (mode === 'apply') {
      await client.query("SELECT pg_advisory_xact_lock(hashtext('srijika.backend.migrations'))");
      await client.query('CREATE SCHEMA IF NOT EXISTS srijika_data');
      await client.query('CREATE SCHEMA IF NOT EXISTS srijika_meta');
      await client.query(
        'CREATE TABLE IF NOT EXISTS srijika_meta.migrations (id text PRIMARY KEY, checksum text NOT NULL)',
      );
    }
    const recorded = await recordedHistory(client, migrations);
    const pending = migrations.slice(recorded.length);
    const reviewId = postgres ? reviewPending(migrations, recorded.length) : undefined;
    if (postgres) await assertPostgresSchema(client, migrations[recorded.length - 1]?.schema ?? {});
    if (mode === 'apply') {
      if (postgres) checkReview(migrations, reviewId, options.review);
      for (const migration of pending) {
        await client.script(migration.sql);
        await client.query('INSERT INTO srijika_meta.migrations (id, checksum) VALUES ($1,$2)', [
          migration.id,
          migration.checksum,
        ]);
      }
      if (postgres && pending.length)
        await assertPostgresSchema(client, migrations.at(-1)?.schema ?? {});
    }
    await client.query('COMMIT');
    return {
      ...(mode === 'inspect' && reviewId && { reviewId }),
      applied: (mode === 'apply' ? migrations : recorded).map((m) => m.id),
      pending: mode === 'inspect' ? pending.map((m) => m.id) : [],
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    if (error instanceof HistoryError || isDrift(error)) throw error;
    if (error instanceof SqliteMigrationError) throw error;
    throw migrationFailure(error, client.dialect);
  } finally {
    await client.close();
  }
}

// Database errors can include row values and connection details. Only expose SQLSTATE.
function databaseCode(error: unknown) {
  return error instanceof Error &&
    'code' in error &&
    typeof error.code === 'string' &&
    /^[A-Z0-9]{5}$/u.test(error.code)
    ? ' (' + error.code + ')'
    : '';
}

function migrationFailure(error: unknown, dialect?: SqlConnection['dialect']): Error {
  return new Error(
    (dialect === 'sqlite' ? 'SQLite' : 'PostgreSQL') +
      ' migration failed' +
      databaseCode(error) +
      '. Review the unapplied SQL and database constraints.',
  );
}

function serializeSql(statements: readonly string[]) {
  return statements.map((statement) => statement + ';').join('\n') + '\n';
}

class SqliteMigrationError extends Error {}

export interface HistoryRow extends Record<string, unknown> {
  id: string;
  checksum: string;
}

export function requireSqliteHistory(migrations: Migration[]) {
  return migrations.map((migration) => {
    if (!migration.sqlite)
      throw new SqliteMigrationError('Missing sqlite.sql for migration ' + migration.id + '.');
    return { id: migration.id, ...migration.sqlite };
  });
}

const sqliteHistoryTable = 'srijika_migrations';
export async function sqliteHistory(client: SqlConnection) {
  const exists = await client.query(
    "SELECT name FROM sqlite_schema WHERE type = 'table' AND name = 'srijika_migrations'",
  );
  if (!exists.rows.length) return [];
  return (
    await client.query<HistoryRow>(
      'SELECT id, checksum FROM ' + sqliteHistoryTable + ' ORDER BY id',
    )
  ).rows;
}

async function checkSqliteTableReplacement(
  client: SqlConnection,
  previous: DatabaseSchema,
  sql: string,
) {
  for (const [name, fields] of Object.entries(previous)) {
    const target = sqliteTable(name);
    if (!sql.includes('DROP TABLE ' + target + ';')) continue;
    const tableName = 'srijika_data_' + name;
    const columns = await client.query<{ name: string }>('PRAGMA table_xinfo(' + target + ')');
    const assets = await client.query(
      "SELECT name FROM sqlite_schema WHERE tbl_name = $1 AND type IN ('index', 'trigger') AND sql IS NOT NULL",
      [tableName],
    );
    if (assets.rows.length || columns.rows.some((column) => !Object.hasOwn(fields, column.name)))
      throw new SqliteMigrationError(
        'SQLite table ' +
          name +
          ' has custom columns, indexes or triggers. Preserve them with an explicit migration.',
      );
  }
}

async function runSqliteMigrations(
  client: SqlConnection,
  mode: 'inspect' | 'apply',
  migrations: Migration[],
) {
  const planned = requireSqliteHistory(migrations);
  const apply = mode === 'apply';
  if (apply) {
    // Rebuilding a table preserves existing row IDs. Validate every reference before commit.
    await client.script('PRAGMA foreign_keys = OFF; PRAGMA legacy_alter_table = ON;');
  }
  await client.query(apply ? 'BEGIN IMMEDIATE' : 'BEGIN');
  if (apply)
    await client.query(
      'CREATE TABLE IF NOT EXISTS ' +
        sqliteHistoryTable +
        ' (id TEXT PRIMARY KEY NOT NULL, checksum TEXT NOT NULL) STRICT',
    );
  const recorded = await sqliteHistory(client);
  for (const [index, row] of recorded.entries()) {
    if (planned[index]?.id !== row.id || planned[index]?.checksum !== row.checksum)
      throw new SqliteMigrationError('Migration history conflict at ' + row.id + '.');
  }
  const pending = planned.slice(recorded.length);
  if (apply) {
    for (const migration of pending) {
      const previous = migrations[Number(migration.id) - 2]?.schema ?? {};
      await checkSqliteTableReplacement(client, previous, migration.sql);
      await client.script(migration.sql);
      await client.query('INSERT INTO ' + sqliteHistoryTable + ' (id, checksum) VALUES ($1,$2)', [
        migration.id,
        migration.checksum,
      ]);
    }
    if ((await client.query('PRAGMA foreign_key_check')).rows.length)
      throw new SqliteMigrationError(
        'SQLite migrations would leave invalid foreign key references.',
      );
  }
  await client.query('COMMIT');
  return {
    applied: (apply ? planned : recorded).map((migration) => migration.id),
    pending: apply ? [] : pending.map((migration) => migration.id),
  };
}
