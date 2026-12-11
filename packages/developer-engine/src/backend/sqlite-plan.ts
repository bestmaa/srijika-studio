import { identifier, type Column, type DatabaseSchema } from './postgres-plan.js';
import { sqliteTable } from './sqlite.js';

const uuidDefault = [
  'hex(randomblob(4))',
  'hex(randomblob(2))',
  "'4' || substr(hex(randomblob(2)), 2)",
  "substr('89ab', (random() & 3) + 1, 1) || substr(hex(randomblob(2)), 2)",
  'hex(randomblob(6))',
].join(" || '-' || ");

function columnDefinition(key: string, field: Column) {
  const column = identifier(key);
  const type = field.type === 'integer' || field.type === 'boolean' ? 'INTEGER' : 'TEXT';
  let definition = column + ' ' + type;
  if (field.primary) definition += ' PRIMARY KEY NOT NULL DEFAULT (lower(' + uuidDefault + '))';
  else if (field.required) definition += ' NOT NULL';
  if (field.unique) definition += ' UNIQUE';
  if (field.type === 'integer')
    definition += ' CHECK (' + column + ' BETWEEN -2147483648 AND 2147483647)';
  if (field.type === 'boolean') definition += ' CHECK (' + column + ' IN (0, 1))';
  if (field.references) {
    const [target, targetKey] = field.references.split('.');
    definition += ' REFERENCES ' + sqliteTable(target!) + ' (' + identifier(targetKey!) + ')';
  }
  return definition;
}

function createTable(name: string, fields: Record<string, Column>) {
  return (
    'CREATE TABLE ' +
    name +
    ' (' +
    Object.entries(fields)
      .map(([key, field]) => columnDefinition(key, field))
      .join(', ') +
    ') STRICT'
  );
}

export function planSqlite(previous: DatabaseSchema, next: DatabaseSchema, rename?: string) {
  const [renamedTable, oldKey, newKey] = rename?.split(/[.=]/u) ?? [];
  const statements: string[] = [];
  for (const [name, fields] of Object.entries(next)) {
    const target = sqliteTable(name);
    const existing = Object.hasOwn(previous, name) ? previous[name] : undefined;
    if (!existing) {
      statements.push(createTable(target, fields));
      continue;
    }
    if (JSON.stringify(existing) === JSON.stringify(fields)) continue;
    const staged = '"srijika_rebuild_' + identifier(name).slice(1);
    const columns = Object.keys(fields).flatMap((key) => {
      const from = name === renamedTable && key === newKey ? oldKey! : key;
      return Object.hasOwn(existing, from) ? [{ from: identifier(from), to: identifier(key) }] : [];
    });
    statements.push(
      createTable(staged, fields),
      'INSERT INTO ' +
        staged +
        ' (' +
        columns.map((column) => column.to).join(', ') +
        ') SELECT ' +
        columns.map((column) => column.from).join(', ') +
        ' FROM ' +
        target,
      'DROP TABLE ' + target,
      'ALTER TABLE ' + staged + ' RENAME TO ' + target,
    );
  }
  for (const name of Object.keys(previous))
    if (!Object.hasOwn(next, name)) statements.push('DROP TABLE ' + sqliteTable(name));
  return statements;
}
