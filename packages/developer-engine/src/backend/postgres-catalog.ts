import { createHash } from 'node:crypto';
import type { SqlConnection } from './database.js';
import type { FieldType } from './model.js';
import { checkSchemas } from './postgres-mapping.js';

type PostgresScalar = FieldType | 'jsonb' | 'bigint' | 'bytea';
type ExternalType = PostgresScalar | `${PostgresScalar}[]`;

// format_type qualifies user types under our fixed pg_catalog search path.
// Extend the adapter projection only after hashing the original catalog shape.
// Older reviews may omit columns that are now supported.
const externalTypes = new Map<string, ExternalType>([
  ['jsonb', 'jsonb'],
  ['bigint', 'bigint'],
  ['bytea', 'bytea'],
  ['uuid[]', 'uuid[]'],
  ['text[]', 'text[]'],
  ['integer[]', 'integer[]'],
  ['boolean[]', 'boolean[]'],
  ['timestamp with time zone[]', 'timestamp[]'],
  ['jsonb[]', 'jsonb[]'],
  ['bigint[]', 'bigint[]'],
  ['bytea[]', 'bytea[]'],
]);

export interface CatalogTable {
  schema: string;
  name: string;
  kind: 'table' | 'view' | 'materialized-view' | 'partitioned' | 'foreign';
  partition: boolean;
  inherits: boolean;
  columns: {
    name: string;
    type: string;
    scalar: ExternalType | null;
    required: boolean;
    default: 'none' | 'uuid' | 'expression';
    generated: boolean;
  }[];
  primary: string[];
  constraints: {
    name: string;
    kind: string;
    columns: string[];
    references?: { schema: string; table: string; columns: string[] };
  }[];
  indexes: {
    name: string;
    columns: string[];
    unique: boolean;
    partial: boolean;
    expression: boolean;
  }[];
  triggers: string[];
  policies: string[];
  rowSecurity: boolean;
  fingerprint: string;
}

const maxRelations = 512;
const maxDetails = 10_000;

// Never transfer raw expressions, view definitions, role lists or trigger arguments.
function digest(expressions: string) {
  return `pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_array(${expressions})::text, 'UTF8')), 'hex')`;
}

export const relations = `SELECT n.nspname AS schema, c.oid AS id, c.relname AS name,
  CASE c.relkind WHEN 'r' THEN 'table' WHEN 'p' THEN 'partitioned' WHEN 'v' THEN 'view'
    WHEN 'm' THEN 'materialized-view' WHEN 'f' THEN 'foreign' END AS kind,
  c.relispartition AS partition, c.relrowsecurity AS "rowSecurity",
  EXISTS (SELECT FROM pg_catalog.pg_inherits WHERE inhrelid = c.oid OR inhparent = c.oid) AS inherits,
  (pg_catalog.has_table_privilege(c.oid, 'SELECT') OR (
    pg_catalog.has_any_column_privilege(c.oid, 'SELECT') AND NOT EXISTS (
      SELECT FROM pg_catalog.pg_attribute a WHERE a.attrelid = c.oid
        AND a.attnum > 0 AND NOT a.attisdropped
        AND NOT pg_catalog.has_column_privilege(c.oid, a.attnum, 'SELECT')
    ))) AS readable,
  ${digest(`c.relforcerowsecurity, c.relpartbound::text, c.relpersistence,
    (SELECT r.ev_action::text FROM pg_catalog.pg_rewrite r
      WHERE r.ev_class = c.oid AND r.rulename = '_RETURN')`)} AS signature
FROM pg_catalog.pg_namespace n
LEFT JOIN pg_catalog.pg_class c ON c.relnamespace = n.oid AND c.relkind IN ('r','v','m','p','f')
  AND ($3::jsonb IS NULL OR EXISTS (
    SELECT FROM pg_catalog.jsonb_to_recordset($3::jsonb) AS chosen(ns text, rel text)
    WHERE chosen.ns COLLATE "C" = n.nspname::text AND chosen.rel COLLATE "C" = c.relname::text
  ))
WHERE n.nspname::text COLLATE "C" = ANY($1::text[])
  AND pg_catalog.has_schema_privilege(n.oid, 'USAGE')
  AND pg_catalog.current_setting('transaction_read_only') = 'on'
ORDER BY n.nspname, c.relname LIMIT $2`;

// Use WITH ORDINALITY for composite keys, whose order can differ from physical column order.
function names(table: string, keys: string, filter = 'true') {
  return `ARRAY(SELECT a.attname FROM pg_catalog.unnest(${keys}) WITH ORDINALITY AS k(num, pos)
    JOIN pg_catalog.pg_attribute a ON a.attrelid = ${table} AND a.attnum = k.num
    WHERE ${filter} ORDER BY k.pos)`;
}

// Match only a direct call to the built-in generator. Avoid deparsing arbitrary
// expressions, which can invoke database-defined output functions.
const columns = `SELECT a.attrelid AS id, 'columns' AS section, a.attnum AS ordinal,
  pg_catalog.jsonb_build_object(
    'name', a.attname, 'type', pg_catalog.format_type(a.atttypid,
      CASE WHEN t.typnamespace = 'pg_catalog'::regnamespace THEN a.atttypmod ELSE -1 END),
    'scalar', CASE WHEN t.typnamespace = 'pg_catalog'::regnamespace AND a.atttypmod = -1 THEN
      CASE t.typname WHEN 'uuid' THEN 'uuid' WHEN 'text' THEN 'text' WHEN 'int4' THEN 'integer'
        WHEN 'bool' THEN 'boolean' WHEN 'timestamptz' THEN 'timestamp' END END,
    'required', a.attnotnull, 'generated', a.attidentity <> '' OR a.attgenerated <> '',
    'default', CASE WHEN d.oid IS NULL THEN 'none'
      WHEN a.atttypid = 'pg_catalog.uuid'::regtype AND pg_catalog.starts_with(
        d.adbin::text, '{FUNCEXPR :funcid ' || 'pg_catalog.gen_random_uuid()'::regprocedure::oid::text || ' '
      ) THEN 'uuid' ELSE 'expression' END
  ) AS item, ${digest('a.attcollation, a.attidentity, a.attgenerated, d.adbin::text')} AS signature
FROM pg_catalog.pg_attribute a
JOIN pg_catalog.pg_type t ON t.oid = a.atttypid
LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
WHERE a.attrelid = ANY($1::oid[]) AND a.attnum > 0 AND NOT a.attisdropped`;

const constraints = `SELECT q.conrelid, 'constraints', 0,
  pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
    'name', q.conname,
    'kind', CASE q.contype WHEN 'p' THEN 'primary' WHEN 'u' THEN 'unique' WHEN 'c' THEN 'check'
      WHEN 'f' THEN 'foreign' WHEN 'x' THEN 'exclusion' WHEN 'n' THEN 'not-null' ELSE 'unknown' END,
    'columns', ${names('q.conrelid', 'q.conkey')},
    'references', CASE WHEN q.contype = 'f' AND q.confrelid = ANY($1::oid[]) THEN pg_catalog.jsonb_build_object(
      'schema', n.nspname, 'table', dest.relname, 'columns', ${names('q.confrelid', 'q.confkey')}
    ) END
  )), ${digest(`pg_catalog.to_jsonb(q) - 'oid' - 'conindid',
    n.nspname, dest.relname, ${names('q.confrelid', 'q.confkey')}`)}
FROM pg_catalog.pg_constraint q
LEFT JOIN pg_catalog.pg_class dest ON dest.oid = q.confrelid
LEFT JOIN pg_catalog.pg_namespace n ON n.oid = dest.relnamespace
WHERE q.conrelid = ANY($1::oid[])`;

const indexes = `SELECT i.indrelid, 'indexes', 0,
  pg_catalog.jsonb_build_object(
    'name', c.relname, 'unique', i.indisunique, 'partial', i.indpred IS NOT NULL,
    'expression', i.indexprs IS NOT NULL,
    'columns', ${names('i.indrelid', 'i.indkey', 'k.pos <= i.indnkeyatts')}
  ), ${digest("c.relam, pg_catalog.to_jsonb(i) - 'indexrelid'")}
FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid
WHERE i.indrelid = ANY($1::oid[])`;

const triggers = `SELECT t.tgrelid, 'triggers', 0, pg_catalog.to_jsonb(t.tgname),
  ${digest("pg_catalog.to_jsonb(t) - 'oid'")}
FROM pg_catalog.pg_trigger t WHERE t.tgrelid = ANY($1::oid[]) AND NOT t.tgisinternal`;

const policies = `SELECT p.polrelid, 'policies', 0, pg_catalog.to_jsonb(p.polname),
  ${digest("pg_catalog.to_jsonb(p) - 'oid'")}
FROM pg_catalog.pg_policy p WHERE p.polrelid = ANY($1::oid[])`;

export const details = `SELECT * FROM (
  ${[columns, constraints, indexes, triggers, policies].join('\nUNION ALL\n')}
  LIMIT $2
) AS entries ORDER BY id, section COLLATE "C", ordinal, COALESCE(item->>'name', item::text) COLLATE "C"`;

type Relation = Pick<
  CatalogTable,
  'schema' | 'name' | 'kind' | 'partition' | 'inherits' | 'rowSecurity'
> & {
  id: number | null;
  readable: boolean;
  signature: string;
};

type Section = 'columns' | 'constraints' | 'indexes' | 'triggers' | 'policies';
type Detail = {
  [K in Section]: { id: number; section: K; item: CatalogTable[K][number]; signature: string };
}[Section];

function add(table: CatalogTable, detail: Detail) {
  switch (detail.section) {
    case 'constraints':
      if (detail.item.kind === 'primary') table.primary = detail.item.columns;
      table.constraints.push(detail.item);
      break;
    case 'triggers':
    case 'policies':
      table[detail.section].push(detail.item);
      break;
    case 'columns':
      table.columns.push(detail.item);
      break;
    case 'indexes':
      table.indexes.push(detail.item);
  }
}

function failed(): never {
  throw new Error(
    'PostgreSQL catalog discovery failed. Check read-only access to all selected schemas and relations.',
  );
}

function oversized(): never {
  throw new Error(
    'PostgreSQL catalog exceeds 512 relations or 10,000 metadata entries. Select fewer schemas.',
  );
}

// The caller owns the read-only snapshot and fixes search_path to pg_catalog.
export async function readPostgresCatalog(
  db: SqlConnection,
  schemas: readonly string[],
  selection?: readonly { schema: string; table: string }[],
): Promise<CatalogTable[]> {
  checkSchemas(schemas);
  if (selection && (!selection.length || selection.length > maxRelations)) failed();
  const pairs = selection?.map(({ schema, table }) => ({ ns: schema, rel: table }));
  const { rows } = await db
    .query<Relation>(relations, [
      schemas,
      maxRelations + schemas.length + 1,
      pairs ? JSON.stringify(pairs) : null,
    ])
    .catch(failed);
  const selected = new Set(rows.map((row) => row.schema));
  if (schemas.some((name) => !selected.has(name))) failed();
  const tables = new Map<number, { table: CatalogTable; signatures: string[] }>();
  for (const { id, readable, signature, ...base } of rows) {
    if (id === null) continue;
    if (!readable) failed();
    if (tables.size >= maxRelations) oversized();
    tables.set(id, {
      table: {
        ...base,
        columns: [],
        primary: [],
        constraints: [],
        indexes: [],
        triggers: [],
        policies: [],
        fingerprint: '',
      },
      signatures: [signature],
    });
  }
  if (selection && tables.size !== selection.length) failed();
  if (!tables.size) return [];
  const entries = await db
    .query<Detail>(details, [[...tables.keys()], maxDetails + 1])
    .catch(failed);
  if (entries.rows.length > maxDetails) oversized();
  for (const entry of entries.rows) {
    const current = tables.get(entry.id);
    if (!current) failed();
    add(current.table, entry);
    current.signatures.push(entry.signature);
  }
  // Relationship labels depend on the selection. Their full definition is already
  // in the server digest, so verifying a subset preserves the same fingerprint.
  return [...tables.values()].map(({ table, signatures }) => ({
    ...table,
    fingerprint: createHash('sha256')
      .update(
        JSON.stringify([table, signatures], (key, value: unknown) =>
          key === 'references' ? undefined : value,
        ),
      )
      .digest('hex'),
    columns: table.columns.map((column) => ({
      ...column,
      scalar: column.scalar ?? externalTypes.get(column.type) ?? null,
    })),
  }));
}
