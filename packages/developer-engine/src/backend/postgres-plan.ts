import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { orderedResources, type BackendField, type BackendResource } from './model.js';

export type Column = Pick<BackendField, 'type' | 'primary' | 'required' | 'unique' | 'references'>;
export type DatabaseSchema = Record<string, Record<string, Column>>;
const sqlTypes = {
  uuid: 'uuid',
  text: 'text',
  integer: 'integer',
  boolean: 'boolean',
  timestamp: 'timestamptz',
};

export function databaseSchema(model: {
  resources: readonly Pick<BackendResource, 'id' | 'fields'>[];
}): DatabaseSchema {
  return Object.fromEntries(
    orderedResources(model.resources).map((r) => [
      r.id,
      Object.fromEntries(
        Object.entries(r.fields)
          .sort(([a], [b]) => a.localeCompare(b, 'en'))
          .map(([name, f]) => [
            name,
            {
              type: f.type,
              ...(f.primary && { primary: true }),
              ...(f.required && { required: true }),
              ...(f.unique && { unique: true }),
              ...(f.references && { references: f.references }),
            },
          ]),
      ),
    ]),
  );
}

export function identifier(name: string) {
  if (!/^[a-z][a-z0-9_]{0,62}$/u.test(name)) throw new Error('Invalid PostgreSQL identifier.');
  return '"' + name + '"';
}

export function table(name: string) {
  return '"srijika_data".' + identifier(name);
}
export function constraint(kind: string, name: string, field: string) {
  return identifier(
    kind +
      '_' +
      createHash('sha256')
        .update(name + '.' + field)
        .digest('hex')
        .slice(0, 24),
  );
}
function definition(name: string, field: Column) {
  return (
    identifier(name) +
    ' ' +
    sqlTypes[field.type] +
    (field.primary ? ' PRIMARY KEY DEFAULT gen_random_uuid()' : field.required ? ' NOT NULL' : '')
  );
}

// A primary key already implies NOT NULL. Keep the original snapshots intact for checksums.
function effectiveSchema(schema: DatabaseSchema): DatabaseSchema {
  return Object.fromEntries(
    Object.entries(schema).map(([name, fields]) => {
      const id = fields['id'];
      return [name, id?.primary ? { ...fields, id: { ...id, required: true } } : fields] as const;
    }),
  );
}

export function sameDatabaseSchema(previous: DatabaseSchema, next: DatabaseSchema) {
  return isDeepStrictEqual(effectiveSchema(previous), effectiveSchema(next));
}

export function planDatabase(previous: DatabaseSchema, next: DatabaseSchema, rename?: string) {
  const sql: string[] = [];
  const warnings: string[] = [];
  if (!rename && sameDatabaseSchema(previous, next)) return { sql, warnings };
  const before = structuredClone(previous);
  // Drop references before changing a target column or its unique constraint.
  for (const [name, fields] of Object.entries(before))
    for (const [key, field] of Object.entries(fields)) {
      if (field.references)
        sql.push('ALTER TABLE ' + table(name) + ' DROP CONSTRAINT ' + constraint('fk', name, key));
    }
  if (rename) {
    const match = /^([a-z][a-z0-9_]*)\.([a-z][a-z0-9_]*)=([a-z][a-z0-9_]*)$/u.exec(rename);
    if (!match) throw new Error('Expected a field rename in the form orders.old=new.');
    const name = match[1]!;
    const oldKey = match[2]!;
    const newKey = match[3]!;
    const fields = Object.hasOwn(before, name) ? before[name] : undefined;
    const old = fields && Object.hasOwn(fields, oldKey) ? fields[oldKey] : undefined;
    if (
      !fields ||
      !old ||
      old.primary ||
      Object.hasOwn(fields, newKey) ||
      !Object.hasOwn(next, name) ||
      !Object.hasOwn(next[name]!, newKey) ||
      Object.hasOwn(next[name]!, oldKey)
    )
      throw new Error('Rename does not match the previous and next schemas.');
    sql.push(
      'ALTER TABLE ' +
        table(name) +
        ' RENAME COLUMN ' +
        identifier(oldKey) +
        ' TO ' +
        identifier(newKey),
    );
    if (old.unique)
      sql.push(
        'ALTER TABLE ' +
          table(name) +
          ' RENAME CONSTRAINT ' +
          constraint('uq', name, oldKey) +
          ' TO ' +
          constraint('uq', name, newKey),
      );
    delete fields[oldKey];
    fields[newKey] = old;
  }
  for (const [name, fields] of Object.entries(before)) {
    if (!Object.hasOwn(next, name)) {
      warnings.push('Dropping table ' + name + ' removes its data.');
      sql.push('DROP TABLE ' + table(name));
      continue;
    }
    for (const key of Object.keys(fields))
      if (!Object.hasOwn(next[name]!, key)) {
        warnings.push(
          'Dropping ' + name + '.' + key + ' removes its data. Declare a rename to preserve it.',
        );
        sql.push('ALTER TABLE ' + table(name) + ' DROP COLUMN ' + identifier(key));
      }
  }
  for (const [name, fields] of Object.entries(next)) {
    const existing = Object.hasOwn(before, name) ? before[name] : undefined;
    if (!existing)
      sql.push(
        'CREATE TABLE ' +
          table(name) +
          ' (' +
          Object.entries(fields)
            .map(([k, v]) => definition(k, v))
            .join(', ') +
          ')',
      );
    for (const [key, field] of Object.entries(fields)) {
      const old = existing && Object.hasOwn(existing, key) ? existing[key] : undefined;
      const alter = 'ALTER TABLE ' + table(name) + ' ';
      const col = 'ALTER COLUMN ' + identifier(key) + ' ';
      if (existing && !old) {
        sql.push(alter + 'ADD COLUMN ' + identifier(key) + ' ' + sqlTypes[field.type]);
        if (field.required) {
          warnings.push(
            'Backfill ' + name + '.' + key + ' in the new migration before SET NOT NULL.',
          );
          sql.push(alter + col + 'SET NOT NULL');
        }
      } else if (old) {
        if (old.type !== field.type) {
          warnings.push('Review the conversion for ' + name + '.' + key + '.');
          sql.push(
            alter +
              col +
              'TYPE ' +
              sqlTypes[field.type] +
              ' USING ' +
              identifier(key) +
              '::' +
              sqlTypes[field.type],
          );
        }
        if (!field.primary && !!old.required !== !!field.required) {
          if (field.required)
            warnings.push('Check null values in ' + name + '.' + key + ' before SET NOT NULL.');
          sql.push(alter + col + (field.required ? 'SET' : 'DROP') + ' NOT NULL');
        }
        if (old.unique && !field.unique)
          sql.push(alter + 'DROP CONSTRAINT ' + constraint('uq', name, key));
      }
      if (field.unique && !old?.unique)
        sql.push(
          alter +
            'ADD CONSTRAINT ' +
            constraint('uq', name, key) +
            ' UNIQUE (' +
            identifier(key) +
            ')',
        );
    }
  }
  for (const [name, fields] of Object.entries(next))
    for (const [key, field] of Object.entries(fields)) {
      if (!field.references) continue;
      const [target, targetKey] = field.references.split('.');
      sql.push(
        'ALTER TABLE ' +
          table(name) +
          ' ADD CONSTRAINT ' +
          constraint('fk', name, key) +
          ' FOREIGN KEY (' +
          identifier(key) +
          ') REFERENCES ' +
          table(target!) +
          ' (' +
          identifier(targetKey!) +
          ')',
      );
    }
  return { sql, warnings };
}
