import type { SqlConnection } from './database.js';
import { constraint, type Column, type DatabaseSchema } from './postgres-plan.js';

const pgTypes = {
  integer: 'int4',
  text: 'text',
  uuid: 'uuid',
  boolean: 'bool',
  timestamp: 'timestamptz',
};

type Live = {
  resource: string;
  field: string;
  datatype: string | null;
  required: boolean;
  uuid_default: boolean | null;
  kind: string | null;
  key_name: string | null;
  valid: boolean | null;
  reference: string | null;
};

// Use one catalog snapshot. Never fetch a row, a default expression, or an index definition.
export const metadata = `SELECT c.relname AS resource, a.attname AS field,
  t.typname AS datatype, a.attnotnull AS required,
  (pg_catalog.pg_get_expr(d.adbin, d.adrelid) IN ('gen_random_uuid()', 'pg_catalog.gen_random_uuid()')
    AND NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_depend dep
      WHERE dep.classid = 'pg_catalog.pg_attrdef'::regclass AND dep.objid = d.oid
        AND dep.refclassid = 'pg_catalog.pg_proc'::regclass
        AND dep.refobjid <> 'pg_catalog.gen_random_uuid()'::regprocedure
    )) AS uuid_default,
  k.contype AS kind, k.conname AS key_name,
  (k.convalidated AND NOT k.condeferrable AND NOT k.condeferred
    AND i.indisvalid AND i.indisready AND i.indislive AND i.indisunique AND i.indimmediate
    AND i.indnkeyatts = 1 AND i.indpred IS NULL AND i.indexprs IS NULL
    AND CASE WHEN k.contype = 'f' THEN
      i.indrelid = dest.oid AND i.indkey[0] = ref.attnum
      AND k.confupdtype = 'a' AND k.confdeltype = 'a' AND k.confmatchtype = 's'
    ELSE i.indrelid = c.oid AND i.indkey[0] = a.attnum AND i.indisprimary = (k.contype = 'p')
      AND (pg_catalog.to_jsonb(i)->>'indnullsnotdistinct') IS DISTINCT FROM 'true'
    END) AS valid,
  dest.relname || '.' || ref.attname AS reference
FROM pg_catalog.pg_namespace n
JOIN pg_catalog.pg_class c ON c.relnamespace = n.oid
JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
LEFT JOIN pg_catalog.pg_type t ON t.oid = a.atttypid AND t.typnamespace = 'pg_catalog'::regnamespace
  AND a.atttypmod = -1 AND a.attgenerated = '' AND a.attidentity = ''
  AND pg_catalog.has_schema_privilege(n.oid, 'USAGE')
  AND pg_catalog.has_column_privilege(c.oid, a.attnum, 'SELECT')
LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum AND t.typname = 'uuid'
LEFT JOIN pg_catalog.pg_constraint k ON k.conrelid = c.oid AND k.conkey = ARRAY[a.attnum]
  AND (k.contype = 'p' OR k.conname = ANY($2::name[]))
LEFT JOIN pg_catalog.pg_index i ON i.indexrelid = k.conindid
LEFT JOIN pg_catalog.pg_class dest ON dest.oid = k.confrelid AND dest.relnamespace = n.oid
LEFT JOIN pg_catalog.pg_attribute ref ON ref.attrelid = dest.oid AND k.confkey = ARRAY[ref.attnum]
  AND ref.attnum > 0 AND NOT ref.attisdropped
WHERE n.nspname = 'srijika_data' AND c.relname = ANY($1::name[])
  AND c.relkind = 'r' AND c.relpersistence = 'p' AND NOT c.relispartition
LIMIT $3`;

function drift(name: string) {
  return new Error(
    'Schema drift at ' + name + '. Review the database and migration history before repairing it.',
  );
}

function key(kind: string, resource: string, field: string) {
  return constraint(kind, resource, field).slice(1, -1);
}

type Expected = { column: Column; unique: string; foreign: string; rows: Live[] };

function checkColumn(name: string, { column, unique, foreign, rows }: Expected) {
  const live = rows[0];
  const uq = rows.find((r) => r.key_name === unique);
  const fk = rows.find((r) => r.key_name === foreign);
  if (
    !live ||
    live.datatype !== pgTypes[column.type] ||
    live.required !== Boolean(column.primary || column.required) ||
    (column.primary && (!live.uuid_default || !rows.some((r) => r.kind === 'p' && r.valid))) ||
    Boolean(column.unique) !== Boolean(uq) ||
    (uq && (uq.kind !== 'u' || !uq.valid)) ||
    Boolean(column.references) !== Boolean(fk) ||
    (fk && (fk.kind !== 'f' || !fk.valid || fk.reference !== column.references))
  )
    throw drift(name);
}

export async function assertPostgresSchema(
  db: SqlConnection,
  schema: DatabaseSchema,
): Promise<void> {
  const resources = Object.keys(schema);
  if (!resources.length) return;
  const names: string[] = [];
  const fields = new Map<string, Expected>();
  const valid = /^[a-z][a-z0-9_]{0,62}$/u;
  for (const [resource, columns] of Object.entries(schema)) {
    if (!valid.test(resource)) throw drift('srijika_data');
    if (!columns?.['id']?.primary || columns['id'].type !== 'uuid') throw drift(resource);
    for (const [name, column] of Object.entries(columns)) {
      if (!valid.test(name) || !column || (column.primary && name !== 'id')) throw drift(resource);
      // Include both reserved names so a removed constraint cannot silently stay in force.
      const unique = key('uq', resource, name);
      const foreign = key('fk', resource, name);
      fields.set(resource + '.' + name, { column, unique, foreign, rows: [] });
      names.push(unique, foreign);
    }
  }
  const limit = fields.size + names.length;
  const { rows } = await db.query<Live>(metadata, [resources, names, limit + 1]).catch(() => {
    throw new Error('PostgreSQL metadata verification failed. Check database access.');
  });
  if (rows.length > limit) throw drift('srijika_data');
  for (const row of rows) {
    const expected = fields.get(row.resource + '.' + row.field);
    if (!expected) throw drift(Object.hasOwn(schema, row.resource) ? row.resource : 'srijika_data');
    expected.rows.push(row);
  }
  for (const [name, expected] of fields) checkColumn(name, expected);
}
