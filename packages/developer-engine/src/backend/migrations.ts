import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { databaseDriver, openBackendDatabase, type SqlConnection } from './database.js';
import { planSqlite } from './sqlite-plan.js';
import { sqliteTable } from './sqlite.js';
import { inspectBackend } from './compiler.js';
import { databaseSchema, planDatabase, type DatabaseSchema } from './postgres-plan.js';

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

export async function planBackendMigration(
  root: string,
  options: { rename?: string; dryRun?: boolean } = {},
) {
  const result = await inspectBackend(root);
  if (!result.model)
    throw new Error(
      result.diagnostics.map((d) => d.file + ':' + d.line + ' ' + d.message).join('\n'),
    );
  const fs = await SrijikaProjectFileSystem.open(root);
  const migrations = await readMigrations(fs.root);
  const schema = databaseSchema(result.model);
  const previous = migrations.at(-1)?.schema ?? {};
  const { sql, warnings } = planDatabase(previous, schema, options.rename);
  const sqlite = (await databaseDriver(fs.root)) === 'sqlite';
  if (sqlite) requireSqliteHistory(migrations);
  const sqliteStatements = sqlite ? planSqlite(previous, schema, options.rename) : [];
  const id = String(migrations.length + 1).padStart(6, '0');
  const script = serializeSql(sql);
  if (sql.length && !options.dryRun) {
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
      if (sqlite)
        await writeFile(join(tmp, 'sqlite.sql'), serializeSql(sqliteStatements), { flag: 'wx' });
      await writeFile(join(tmp, 'schema.json'), JSON.stringify(schema, null, 2) + '\n', {
        flag: 'wx',
      });
      await rename(tmp, join(parent, id));
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  }
  return {
    id: sql.length ? id : null,
    warnings,
    sql: sql.length ? (sqlite ? serializeSql(sqliteStatements) : script) : '',
  };
}

export async function runBackendMigrations(
  root: string,
  mode: 'inspect' | 'apply',
  connectionString?: string,
) {
  const migrations = await readMigrations(root);
  const client = await openBackendDatabase(root, 'migration', connectionString);
  try {
    if (client.dialect === 'sqlite') return await runSqliteMigrations(client, mode, migrations);
    await client.query('BEGIN');
    if (mode === 'apply') {
      await client.query("SELECT pg_advisory_xact_lock(hashtext('srijika.backend.migrations'))");
      await client.query('CREATE SCHEMA IF NOT EXISTS srijika_data');
      await client.query('CREATE SCHEMA IF NOT EXISTS srijika_meta');
      await client.query(
        'CREATE TABLE IF NOT EXISTS srijika_meta.migrations (id text PRIMARY KEY, checksum text NOT NULL)',
      );
    }
    const exists = await client.query<{ name: string | null }>(
      "SELECT to_regclass('srijika_meta.migrations')::text AS name",
    );
    const recorded = exists.rows[0]?.name
      ? (
          await client.query<{ id: string; checksum: string }>(
            'SELECT id, checksum FROM srijika_meta.migrations ORDER BY id',
          )
        ).rows
      : [];
    for (const [index, row] of recorded.entries()) {
      if (migrations[index]?.id !== row.id || migrations[index]?.checksum !== row.checksum)
        throw new Error('Migration history conflict at ' + row.id + '.');
    }
    const pending = migrations.slice(recorded.length);
    if (mode === 'apply')
      for (const migration of pending) {
        await client.script(migration.sql);
        await client.query('INSERT INTO srijika_meta.migrations (id, checksum) VALUES ($1,$2)', [
          migration.id,
          migration.checksum,
        ]);
      }
    await client.query('COMMIT');
    return {
      applied: (mode === 'apply' ? migrations : recorded).map((m) => m.id),
      pending: mode === 'inspect' ? pending.map((m) => m.id) : [],
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    if (error instanceof Error && error.message.startsWith('Migration history conflict at '))
      throw error;
    if (error instanceof SqliteMigrationError) throw error;
    throw migrationFailure(error, client.dialect);
  } finally {
    await client.close();
  }
}

// Database errors can include row values and connection details. Only expose SQLSTATE.
function migrationFailure(error: unknown, dialect?: SqlConnection['dialect']): Error {
  const code =
    error instanceof Error &&
    'code' in error &&
    typeof error.code === 'string' &&
    /^[A-Z0-9]{5}$/u.test(error.code)
      ? ' (' + error.code + ')'
      : '';
  return new Error(
    (dialect === 'sqlite' ? 'SQLite' : 'PostgreSQL') +
      ' migration failed' +
      code +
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
