import { Type, type Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import type { CatalogTable } from './postgres-catalog.js';

const identifier = Type.String({ pattern: '^[a-z][a-z0-9_]{0,62}$' });
const name = Type.String({ minLength: 1, maxLength: 63 });
const entry = Type.Object(
  {
    schema: name,
    table: name,
    resource: identifier,
    fields: Type.Record(identifier, name, {
      minProperties: 1,
      maxProperties: 1600,
      additionalProperties: false,
    }),
    expose: Type.Optional(Type.Array(identifier, { uniqueItems: true, maxItems: 1600 })),
  },
  { additionalProperties: false },
);
const mapping = Type.Object(
  {
    version: Type.Literal(1),
    resources: Type.Array(entry, { minItems: 1, maxItems: 512 }),
  },
  { additionalProperties: false },
);

type Selection = Static<typeof entry>;
export function parsePostgresMapping(input: unknown) {
  if (!Value.Check(mapping, input))
    throw new Error('Expected version 1 with explicit resource, table and column mappings.');
  return input.resources;
}

export function checkSchemas(names: readonly string[]) {
  if (!names.length || names.length > 32 || new Set(names).size !== names.length)
    throw new Error('Choose 1 to 32 distinct PostgreSQL schemas.');
  for (const name of names) {
    if (
      !name.trim() ||
      name.includes('\0') ||
      Buffer.byteLength(name) > 63 ||
      /^pg_/iu.test(name) ||
      ['information_schema', 'srijika_meta', 'srijika_data'].includes(name.toLowerCase())
    )
      throw new Error('Invalid or reserved schema. Select only external PostgreSQL schemas.');
  }
}

function blockers(table: CatalogTable) {
  const issues: string[] = [];
  if (table.kind !== 'table' || table.inherits || table.partition)
    issues.push('Only ordinary, independent tables can be mapped.');
  if (!table.primary.length) issues.push('A primary key is required.');
  for (const key of table.primary) {
    const column = table.columns.find((c) => c.name === key);
    if (
      !column?.scalar ||
      !['uuid', 'text', 'integer', 'bigint', 'boolean'].includes(column.scalar)
    )
      issues.push('Unsupported primary key column: ' + key);
  }
  if (table.triggers.length) issues.push('Review custom triggers before adoption.');
  if (table.rowSecurity || table.policies.length)
    issues.push('Review row security and policies before adoption.');
  return issues;
}

export function discoveryTables(tables: CatalogTable[]) {
  const normalized = (table: CatalogTable) => table.name.toLowerCase().replace(/[^a-z0-9]+/gu, '_');
  const seen = new Set<string>();
  const ambiguous = new Set<string>();
  for (const table of tables) {
    const key = normalized(table);
    if (seen.has(key)) ambiguous.add(key);
    seen.add(key);
  }
  return tables.map((table) => {
    const issues = blockers(table);
    if (ambiguous.has(normalized(table)))
      issues.push('Ambiguous resource name. Assign a distinct owner explicitly.');
    for (const column of table.columns) {
      if (!column.scalar) issues.push('Unsupported column type: ' + column.name);
      if (column.generated) issues.push('Generated or identity column: ' + column.name);
    }
    return { ...table, issues };
  });
}

function validOwner(name: string) {
  if (['constructor', 'prototype', '__proto__'].includes(name))
    throw new Error('Reserved mapping identifier.');
}

function mapFields(selection: Selection, table: CatalogTable) {
  const fields = selection.fields;
  if (table.primary.length === 1 && fields['id'] !== table.primary[0])
    throw new Error('Map the primary key to id.');
  const entries = Object.entries(fields);
  const aliases = new Map(entries.map(([key, value]) => [value, key]));
  if (aliases.size !== entries.length)
    throw new Error('Ambiguous mapping. A column cannot have two field owners.');
  const primaryKey = table.primary.map((column) => {
    const mapped = aliases.get(column);
    if (!mapped) throw new Error('Map every component of the composite primary key.');
    return mapped;
  });
  const columns = new Map(table.columns.map((column) => [column.name, column]));
  const exposed = new Set(selection.expose ?? []);
  for (const key of exposed)
    if (!Object.hasOwn(fields, key)) throw new Error('Exposure requires a mapped field.');
  const mappedFields = entries
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([name, source]) => {
      validOwner(name);
      const column = columns.get(source);
      if (!column || !column.scalar || column.generated)
        throw new Error('Unknown, generated or unsupported mapped column: ' + name);
      return {
        name,
        column: column.name,
        type: column.scalar,
        required: column.required,
        primary: table.primary.includes(column.name),
        private: !exposed.has(name),
      };
    });
  return {
    ...(primaryKey.length > 1 && { primaryKey }),
    fields: mappedFields,
  };
}

export function mapPostgresResources(tables: CatalogTable[], selected: Selection[]) {
  const owners = new Set<string>();
  const sources = new Set<CatalogTable>();
  return selected
    .map((selection) => {
      const { resource, schema, table } = selection;
      validOwner(resource);
      const relation = tables.find((t) => t.name === table && t.schema === schema);
      if (!relation)
        throw new Error('Unknown relation in the selected schemas for ' + resource + '.');
      if (owners.has(resource) || sources.has(relation))
        throw new Error('Ambiguous table or resource ownership.');
      const issues = blockers(relation);
      if (issues.length) throw new Error(resource + ': ' + issues.join(' '));
      owners.add(resource);
      sources.add(relation);
      return {
        resource,
        schema,
        table,
        fingerprint: relation.fingerprint,
        ...mapFields(selection, relation),
      };
    })
    .sort((a, b) => (a.resource < b.resource ? -1 : a.resource > b.resource ? 1 : 0));
}

export type PostgresResources = ReturnType<typeof mapPostgresResources>;
