import type { SQLInputValue } from 'node:sqlite';
import type { SqlConnection } from './database.js';
import { identifier } from './postgres-plan.js';

export function sqliteTable(name: string) {
  return '"srijika_data_' + identifier(name).slice(1);
}

function input(value: unknown): SQLInputValue {
  if (typeof value === 'boolean') return Number(value);
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string' && value.includes('\0'))
    throw new Error('SQLite text values cannot contain NUL characters.');
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'bigint' ||
    value instanceof Uint8Array
  )
    return value;
  throw new Error('Value cannot be bound as a SQLite parameter.');
}

export async function connectSqlite(path: string, release: () => Promise<void>) {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(path, {
    enableForeignKeyConstraints: true,
    enableDoubleQuotedStringLiterals: false,
  });
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    const connection: SqlConnection = {
      dialect: 'sqlite',
      query<T extends Record<string, unknown>>(sql: string, values: unknown[] = []) {
        return Promise.resolve().then(() => {
          const statement = db.prepare(sql);
          const binds = Object.fromEntries(values.map((value, i) => ['$' + (i + 1), input(value)]));
          return { rows: (values.length ? statement.all(binds) : statement.all()) as T[] };
        });
      },
      script(sql) {
        return Promise.resolve().then(() => db.exec(sql));
      },
      async close() {
        try {
          db.close();
        } finally {
          await release();
        }
      },
    };
    return connection;
  } catch (error) {
    db.close();
    throw error;
  }
}
