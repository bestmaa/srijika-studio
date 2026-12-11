import { mkdir, open, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { connectSqlite } from './sqlite.js';
import { SrijikaProjectFileSystem } from '../project-filesystem.js';

export const databaseDrivers = ['pglite', 'postgres', 'sqlite'] as const;
export type DatabaseDriver = (typeof databaseDrivers)[number];
export function isDatabaseDriver(value: unknown): value is DatabaseDriver {
  return databaseDrivers.some((driver) => driver === value);
}
export const configFile = 'srijika.database.json';
export interface SqlConnection {
  readonly dialect?: 'sqlite';
  query<T extends Record<string, unknown>>(sql: string, values?: unknown[]): Promise<{ rows: T[] }>;
  script(sql: string): Promise<void>;
  close(): Promise<void>;
}

export async function databaseDriver(root: string): Promise<DatabaseDriver> {
  const fs = await SrijikaProjectFileSystem.open(root);
  if (!(await fs.isRegularFile(configFile))) return 'postgres';
  const data: unknown = JSON.parse((await fs.readText(configFile, 4096)).source);
  if (
    data &&
    typeof data === 'object' &&
    'version' in data &&
    data.version === 1 &&
    'driver' in data &&
    isDatabaseDriver(data.driver)
  )
    return data.driver;
  throw new Error(
    'Expected version 1 and driver pglite, postgres or sqlite in ' + configFile + '.',
  );
}

async function ensureDirectory(fs: SrijikaProjectFileSystem, path: string) {
  try {
    await mkdir(fs.resolve(path), { mode: 0o700 });
  } catch (e) {
    if (!(e instanceof Error && 'code' in e && e.code === 'EEXIST')) throw e;
  }
  await fs.inspectDirectory(path);
}

export async function initializeBackend(root: string, driver: DatabaseDriver) {
  const fs = await SrijikaProjectFileSystem.open(root);
  if (await fs.isRegularFile(configFile)) {
    if ((await databaseDriver(root)) !== driver)
      throw new Error(
        'A database driver is already configured. Use the documented cutover workflow.',
      );
    return { driver, created: false };
  }
  await ensureDirectory(fs, 'src');
  await ensureDirectory(fs, 'src/features');
  await writeFile(fs.resolve(configFile), JSON.stringify({ version: 1, driver }, null, 2) + '\n', {
    flag: 'wx',
  });
  return { driver, created: true };
}

async function lockLocalDatabase(root: string, driver: 'pglite' | 'sqlite') {
  const fs = await SrijikaProjectFileSystem.open(root);
  await ensureDirectory(fs, '.srijika');
  await ensureDirectory(fs, '.srijika/local-db');
  const local = fs.resolve('.srijika/local-db');
  const ignore = join(local, '.gitignore');
  try {
    await writeFile(ignore, '*\n', { flag: 'wx' });
  } catch (e) {
    if (!(e instanceof Error && 'code' in e && e.code === 'EEXIST')) throw e;
  }
  const lockPath = join(local, 'owner.lock');
  const lock = await open(lockPath, 'wx', 0o600).catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST')
      throw new Error('Local database is in use. Stop the other process before retrying.');
    throw error;
  });
  async function release() {
    await lock.close();
    await unlink(lockPath);
  }
  try {
    await lock.writeFile(String(process.pid) + '\n');
    if ((await databaseDriver(root)) !== driver)
      throw new Error('The database driver changed. Reopen the project with the selected driver.');
    return { local, fs, release };
  } catch (e) {
    await release();
    throw e;
  }
}

export async function openLocalDatabase(root: string) {
  const { local, fs, release } = await lockLocalDatabase(root, 'pglite');
  try {
    await ensureDirectory(fs, '.srijika/local-db/data');
    const { PGlite } = await import('@electric-sql/pglite');
    const db = await PGlite.create(join(local, 'data'));
    return {
      db,
      close: async () => {
        try {
          await db.close();
        } finally {
          await release();
        }
      },
    };
  } catch (e) {
    await release();
    throw e;
  }
}

export async function openSqliteDatabase(root: string) {
  const { local, fs, release } = await lockLocalDatabase(root, 'sqlite');
  try {
    for (const file of ['data.sqlite', 'data.sqlite-journal', 'data.sqlite-wal', 'data.sqlite-shm'])
      await fs.isRegularFile('.srijika/local-db/' + file);
    return await connectSqlite(join(local, 'data.sqlite'), release);
  } catch (error) {
    await release();
    throw error;
  }
}

export async function openServerDatabase(url: string): Promise<SqlConnection> {
  const { Client } = await import('pg');
  try {
    const client = new Client({ connectionString: url, connectionTimeoutMillis: 10000 });
    await client.connect();
    return {
      query: (sql, args) => client.query(sql, args),
      script: async (sql) => {
        await client.query(sql);
      },
      close: () => client.end(),
    };
  } catch {
    throw new Error(
      'Could not open PostgreSQL. Check the connection URL and database credentials.',
    );
  }
}

export async function openBackendDatabase(
  root: string,
  role: 'runtime' | 'migration',
  overrideUrl?: string,
): Promise<SqlConnection> {
  const driver = overrideUrl ? 'postgres' : await databaseDriver(root);
  if (driver === 'sqlite') return openSqliteDatabase(root);
  if (driver === 'pglite') {
    const { db, close } = await openLocalDatabase(root);
    return {
      query: (sql, args) => db.query(sql, args),
      script: async (sql) => {
        await db.exec(sql);
      },
      close,
    };
  }
  const url =
    overrideUrl ||
    (role === 'migration' && process.env['MIGRATION_DATABASE_URL']) ||
    process.env['DATABASE_URL'];
  if (!url) throw new Error('Set the PostgreSQL connection URL for the selected database role.');
  return openServerDatabase(url);
}
