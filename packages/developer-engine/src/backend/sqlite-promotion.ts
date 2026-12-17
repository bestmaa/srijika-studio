import { createHash } from 'node:crypto';
import type { BackendTarget } from './binding-plan.js';
import { inspectBackend } from './compiler.js';
import { openSqliteDatabase, type SqlConnection } from './database.js';
import { requireSqliteHistory, sqliteHistory, type Migration } from './migrations.js';
import {
  constraint,
  databaseSchema,
  identifier,
  table,
  type DatabaseSchema,
} from './postgres-plan.js';
import { sqliteTable } from './sqlite.js';

const batchSize = 200;

export async function openSqlitePromotionSource(
  root: string,
  migrations: Migration[],
  target: BackendTarget,
) {
  const schema = migrations.at(-1)!.schema;
  const { model } = await inspectBackend(root, target);
  if (!model || JSON.stringify(databaseSchema(model)) !== JSON.stringify(schema))
    throw new Error('Plan and apply all resource schema changes before transferring SQLite.');
  const expected = requireSqliteHistory(migrations).map(({ id, checksum }) => ({ id, checksum }));
  const local = await openSqliteDatabase(root);
  try {
    await local.query('BEGIN IMMEDIATE');
    if (JSON.stringify(await sqliteHistory(local)) !== JSON.stringify(expected))
      throw new Error(
        'Apply outstanding SQLite migrations and resolve any history conflict before transfer.',
      );
    if ((await local.query('PRAGMA foreign_key_check')).rows.length)
      throw new Error('Resolve invalid SQLite foreign key references before transfer.');
    const counts = await inspectSource(local, schema);
    return {
      counts,
      async fingerprint() {
        const digest = createHash('sha256');
        for (const [name, fields] of Object.entries(schema)) {
          digest.update(JSON.stringify([name, fields]));
          for await (const rows of batches(local, name, fields))
            digest.update(JSON.stringify(rows));
        }
        return digest.digest('hex');
      },
      async restore(remote: SqlConnection) {
        await applyPostgresHistory(remote, migrations);
        await ensureCopyCompatible(remote);
        await deferForeignKeys(remote, schema, true);
        // The SQLite snapshot is authoritative, including changes to migration seed data.
        if (counts.size)
          await remote.query('TRUNCATE TABLE ' + [...counts.keys()].map(table).join(', '));
        for (const name of counts.keys()) await copyTable(local, remote, name, schema[name]!);
        await remote.query('SET CONSTRAINTS ALL IMMEDIATE');
        await deferForeignKeys(remote, schema, false);
      },
      close: () => local.close(),
    };
  } catch (error) {
    await local.close();
    throw error;
  }
}

async function inspectSource(local: SqlConnection, schema: DatabaseSchema) {
  const tables = await local.query<{ name: string }>(
    "SELECT name FROM sqlite_schema WHERE type = 'table' AND name GLOB 'srijika_data_*' ORDER BY name",
  );
  const expected = Object.keys(schema)
    .map((name) => 'srijika_data_' + name)
    .sort();
  if (JSON.stringify(tables.rows.map(({ name }) => name)) !== JSON.stringify(expected))
    throw new Error('SQLite tables differ from the applied schema.');
  const counts = new Map<string, string>();
  for (const [name, fields] of Object.entries(schema)) {
    const source = sqliteTable(name);
    const columns = await local.query<{
      name: string;
      type: string;
      notnull: number;
      pk: number;
      hidden: number;
    }>('PRAGMA table_xinfo(' + source + ')');
    const matches = columns.rows.every((column) => {
      const field = Object.hasOwn(fields, column.name) && fields[column.name];
      if (!field) return false;
      const integer = field.type === 'boolean' || field.type === 'integer';
      return (
        column.type === (integer ? 'INTEGER' : 'TEXT') &&
        column.pk === Number(!!field.primary) &&
        column.notnull === Number(!!field.primary || !!field.required) &&
        column.hidden === 0
      );
    });
    if (!matches || columns.rows.length !== Object.keys(fields).length)
      throw new Error('SQLite columns differ from the applied schema for ' + name + '.');
    const invalid = Object.keys(fields)
      .filter((key) => fields[key]!.type === 'boolean')
      .map(identifier)
      .map(
        (key) =>
          key + ' IS NOT NULL AND (typeof(' + key + ") <> 'integer' OR " + key + ' NOT IN (0, 1))',
      );
    if (
      invalid.length &&
      (await local.query('SELECT 1 FROM ' + source + ' WHERE ' + invalid.join(' OR ') + ' LIMIT 1'))
        .rows.length
    )
      throw new Error('Invalid SQLite boolean in ' + name + '. Correct the data before transfer.');
    const textColumns = Object.keys(fields).filter((key) =>
      ['uuid', 'text', 'timestamp'].includes(fields[key]!.type),
    );
    const nullByte = textColumns.map(
      (key) => 'instr(CAST(' + identifier(key) + " AS BLOB), x'00') > 0",
    );
    if (
      (
        await local.query(
          'SELECT 1 FROM ' + source + ' WHERE ' + nullByte.join(' OR ') + ' LIMIT 1',
        )
      ).rows.length
    )
      throw new Error(
        'SQLite data in ' + name + ' contains a NUL character. Correct the data before transfer.',
      );
    const { rows } = await local.query<{ count: string }>(
      'SELECT CAST(count(*) AS TEXT) AS count FROM ' + source,
    );
    counts.set(name, rows[0]!.count);
  }
  return counts;
}

async function applyPostgresHistory(remote: SqlConnection, migrations: Migration[]) {
  await remote.query('CREATE SCHEMA srijika_data');
  await remote.query('CREATE SCHEMA srijika_meta');
  await remote.query(
    'CREATE TABLE srijika_meta.migrations (id text PRIMARY KEY, checksum text NOT NULL)',
  );
  for (const migration of migrations) {
    await remote.script(migration.sql);
    await remote.query('INSERT INTO srijika_meta.migrations (id, checksum) VALUES ($1, $2)', [
      migration.id,
      migration.checksum,
    ]);
  }
}

async function ensureCopyCompatible(remote: SqlConnection) {
  const { rows } = await remote.query(
    'SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid ' +
      'JOIN pg_namespace n ON n.oid = c.relnamespace ' +
      "WHERE n.nspname = 'srijika_data' AND NOT t.tgisinternal AND t.tgenabled <> 'D' LIMIT 1",
  );
  if (rows.length)
    throw new Error(
      'The destination migrations install active user triggers. Move trigger creation to a migration after cutover.',
    );
}

async function deferForeignKeys(remote: SqlConnection, schema: DatabaseSchema, defer: boolean) {
  for (const [name, fields] of Object.entries(schema)) {
    for (const [key, field] of Object.entries(fields)) {
      if (field.references)
        await remote.query(
          'ALTER TABLE ' +
            table(name) +
            ' ALTER CONSTRAINT ' +
            constraint('fk', name, key) +
            (defer ? ' DEFERRABLE INITIALLY DEFERRED' : ' NOT DEFERRABLE'),
        );
    }
  }
}

async function* batches(local: SqlConnection, name: string, fields: DatabaseSchema[string]) {
  const keys = Object.keys(fields);
  const columns = keys.map(identifier).join(', ');
  // PostgreSQL statements have a finite parameter budget.
  const limit = Math.min(batchSize, Math.floor(60_000 / keys.length));
  let cursor: string | undefined;
  for (;;) {
    const { rows } = await local.query<{ id: string }>(
      'SELECT ' +
        columns +
        ' FROM ' +
        sqliteTable(name) +
        (cursor === undefined ? '' : ' WHERE id > $1') +
        ' ORDER BY id LIMIT ' +
        limit,
      cursor === undefined ? [] : [cursor],
    );
    if (!rows.length) break;
    yield rows;
    cursor = rows.at(-1)!.id;
  }
}

async function copyTable(
  local: SqlConnection,
  remote: SqlConnection,
  name: string,
  fields: DatabaseSchema[string],
) {
  const keys = Object.keys(fields);
  const columns = keys.map(identifier).join(', ');
  for await (const rows of batches(local, name, fields)) {
    const values: unknown[] = [];
    const tuples = rows.map(
      (row) =>
        '(' +
        keys
          .map((key) => {
            const value = (row as Record<string, unknown>)[key];
            values.push(fields[key]!.type === 'boolean' && value != null ? value === 1 : value);
            return '$' + values.length;
          })
          .join(', ') +
        ')',
    );
    const restored = await remote.query<{ id: string }>(
      'INSERT INTO ' +
        table(name) +
        ' (' +
        columns +
        ') VALUES ' +
        tuples.join(', ') +
        ' RETURNING id',
      values,
    );
    if (
      JSON.stringify(restored.rows.map(({ id }) => id).sort()) !==
      JSON.stringify(rows.map(({ id }) => id).sort())
    )
      throw new Error('Restored record IDs differ for ' + name + '.');
  }
}
