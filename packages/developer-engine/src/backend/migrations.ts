import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { inspectBackend } from './compiler.js';
import { databaseSchema, planDatabase, type DatabaseSchema } from './postgres-plan.js';

interface Migration {
  id: string;
  schema: DatabaseSchema;
  sql: string;
  checksum: string;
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
    migrations.push({ id: e.name, schema, sql, checksum });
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
  const { sql, warnings } = planDatabase(migrations.at(-1)?.schema ?? {}, schema, options.rename);
  const id = String(migrations.length + 1).padStart(6, '0');
  const script = sql.map((s) => s + ';').join('\n') + '\n';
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
      await writeFile(join(tmp, 'schema.json'), JSON.stringify(schema, null, 2) + '\n', {
        flag: 'wx',
      });
      await rename(tmp, join(parent, id));
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  }
  return { id: sql.length ? id : null, warnings, sql: sql.length ? script : '' };
}

export async function runBackendMigrations(
  root: string,
  mode: 'inspect' | 'apply',
  connectionString = process.env['MIGRATION_DATABASE_URL'] || process.env['DATABASE_URL'],
) {
  if (!connectionString) throw new Error('Set MIGRATION_DATABASE_URL or DATABASE_URL.');
  const migrations = await readMigrations(root);
  const { Client } = await import('pg');
  let client: InstanceType<typeof Client>;
  try {
    client = new Client({ connectionString, connectionTimeoutMillis: 10000 });
    await client.connect();
  } catch {
    throw new Error(
      'Could not connect to the migration database. Check the server and migration credentials.',
    );
  }
  try {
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
        await client.query(migration.sql);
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
    throw migrationFailure(error);
  } finally {
    await client.end();
  }
}

// Database errors can include row values and connection details. Only expose SQLSTATE.
function migrationFailure(error: unknown): Error {
  const code =
    error instanceof Error &&
    'code' in error &&
    typeof error.code === 'string' &&
    /^[A-Z0-9]{5}$/u.test(error.code)
      ? ' (' + error.code + ')'
      : '';
  return new Error(
    'PostgreSQL migration failed' + code + '. Review the unapplied SQL and database constraints.',
  );
}
