import { historyReviewId } from './postgres-history.js';
import { createHash } from 'node:crypto';
import { databaseDriver, openBackendDatabase, type SqlConnection } from './database.js';
import {
  planBackendMigration,
  readMigrations,
  runBackendMigrations,
  verifyRuntimeSchema,
} from './migrations.js';
import { inspectBackend } from './compiler.js';
import { databaseSchema, identifier, table, type DatabaseSchema } from './postgres-plan.js';
import { sqliteTable } from './sqlite.js';

export async function inspectBackendSetup(root: string) {
  const driver = await databaseDriver(root);
  const history = await readMigrations(root);
  const proposal = await planBackendMigration(root, { dryRun: true });
  const model = (await inspectBackend(root)).model;
  if (!model) throw new Error('Backend changed while planning. Run backend check again.');
  const migrations = history.map((m) => ({
    id: m.id,
    checksum: m.sqlite && driver === 'sqlite' ? m.sqlite.checksum : m.checksum,
    sql: driver === 'sqlite' ? m.sqlite?.sql : m.sql,
  }));
  const schema = databaseSchema(model);
  const inputs = { driver, migrations, schema, ...proposal };
  const planId = createHash('sha256').update(JSON.stringify(inputs)).digest('hex');
  return { ...inputs, planId, next: 'srijika backend setup --apply ' + planId };
}

const pgTypes = {
  integer: 'int4',
  text: 'text',
  uuid: 'uuid',
  boolean: 'bool',
  timestamp: 'timestamptz',
};
type Live = { name: string; type: string; required: boolean | number; pk: boolean | number };
async function checkSchema(db: SqlConnection, schema: DatabaseSchema) {
  const sqlite = db.dialect === 'sqlite';
  for (const [name, fields] of Object.entries(schema)) {
    const target = sqlite ? sqliteTable(name) : table(name);
    const columns = sqlite
      ? await db.query<Live>(
          'SELECT name,type,"notnull" AS required,pk FROM pragma_table_info($1)',
          ['srijika_data_' + name],
        )
      : await db.query<Live>(
          `SELECT a.attname AS name,t.typname AS type,a.attnotnull AS required,
   EXISTS(SELECT 1 FROM pg_index i WHERE i.indrelid=c.oid AND i.indisprimary AND a.attnum=ANY(i.indkey)) AS pk
   FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid JOIN pg_type t ON t.oid=a.atttypid
   WHERE c.oid=to_regclass($1) AND a.attnum>0 AND NOT a.attisdropped`,
          [target],
        );
    if (columns.rows.length !== Object.keys(fields).length) throw drift(name);
    for (const [key, f] of Object.entries(fields)) {
      const col = columns.rows.find((c) => c.name === key);
      const type = sqlite
        ? f.type === 'boolean' || f.type === 'integer'
          ? 'INTEGER'
          : 'TEXT'
        : pgTypes[f.type];
      if (
        !col ||
        col.type !== type ||
        Boolean(col.required) !== Boolean(f.primary || f.required) ||
        Boolean(col.pk) !== Boolean(f.primary)
      )
        throw drift(name + '.' + key);
    }
    await db.query(
      'SELECT ' + Object.keys(fields).map(identifier).join(', ') + ' FROM ' + target + ' LIMIT 0',
    );
  }
}
function drift(name: string) {
  return new Error(
    'Schema drift at ' + name + '. Review the database and migration history before repairing it.',
  );
}
export async function verifyBackendSetup(root: string) {
  const plan = await inspectBackendSetup(root);
  if (plan.id)
    throw new Error(
      'Missing migration plan ' + plan.id + '. Run srijika backend setup from the API root.',
    );
  if (!plan.migrations.length) return { driver: plan.driver, applied: [], verified: true };
  if (plan.driver === 'postgres')
    return { driver: plan.driver, ...(await verifyRuntimeSchema(root, plan.schema)) };
  const history = await runBackendMigrations(root, 'inspect');
  if (history.pending.length)
    throw new Error(
      'Unapplied migrations ' +
        history.pending.join(', ') +
        '. Review srijika backend setup from the API root.',
    );
  const db = await openBackendDatabase(root, 'runtime');
  try {
    await checkSchema(db, plan.schema);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Schema drift at ')) throw error;
    throw new Error(
      'Runtime database verification failed. Check database selection and read access.',
      { cause: error },
    );
  } finally {
    await db.close();
  }
  return { driver: plan.driver, applied: history.applied, verified: true };
}
export async function applyBackendSetup(root: string, planId: string) {
  const plan = await inspectBackendSetup(root);
  if (planId !== plan.planId)
    throw new Error('Stale setup plan. Review srijika backend setup again.');
  if (plan.id) {
    const saved = await planBackendMigration(root);
    if (saved.id !== plan.id || saved.sql !== plan.sql)
      throw new Error('Migration changed while writing. Review setup again.');
  }
  const current = await inspectBackendSetup(root);
  if (
    current.id ||
    current.driver !== plan.driver ||
    JSON.stringify(current.schema) !== JSON.stringify(plan.schema) ||
    JSON.stringify(current.migrations.slice(0, plan.migrations.length)) !==
      JSON.stringify(plan.migrations) ||
    current.migrations.length !== plan.migrations.length + Number(Boolean(plan.id)) ||
    (plan.id && current.migrations.at(-1)?.sql !== plan.sql)
  )
    throw new Error('Migration history changed. Review setup again.');
  if (current.migrations.length)
    await runBackendMigrations(
      root,
      'apply',
      undefined,
      current.driver === 'postgres' ? { review: historyReviewId(current.migrations) } : {},
    );
  return verifyBackendSetup(root);
}
