import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Client } from 'pg';
import { expect, onTestFinished, vi } from 'vitest';
import { inspectBackend } from '../src/backend/compiler.js';
import { createBackendHttpApp } from '../src/backend/http.js';
import {
  planBackendMigration,
  readMigrations,
  runBackendMigrations,
} from '../src/backend/migrations.js';
import { withPostgres, withVerifier, type Verifier } from './rust-postgres.js';

const declaration = `export default {
  id: 'orders',
  fields: {
    id: { type: 'uuid', primary: true },
    note: { type: 'text', unique: true, required: true },
    amount: { type: 'integer' },
    paid: { type: 'boolean' },
    placed: { type: 'timestamp' },
    parent: { type: 'uuid', references: 'orders.id' },
  },
  operations: { list: { policy: 'reader' } },
};`;

const inserted = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  note: "Café 'नमस्ते' $1",
  amount: -2147483648,
  paid: false,
  placed: '2026-01-01T18:45:30.456Z',
  parent: null,
};

async function prepare(root: string, admin: Client, url: string) {
  const feature = join(root, 'src/features/orders');
  await mkdir(feature, { recursive: true });
  await writeFile(join(feature, 'orders.resource.ts'), declaration);
  await planBackendMigration(root);
  await runBackendMigrations(root, 'apply', url);
  await admin.query(`
    GRANT USAGE ON SCHEMA srijika_data, srijika_meta TO orders_runtime, orders_reader;
    GRANT SELECT ON srijika_meta.migrations, srijika_data.orders TO orders_runtime, orders_reader;
    GRANT INSERT, UPDATE, DELETE ON srijika_data.orders TO orders_runtime;
    ALTER ROLE orders_reader SET default_transaction_read_only = on;
  `);
  const rights = await admin.query(`
    SELECT has_schema_privilege('orders_runtime','srijika_data','CREATE') AS ddl,
      has_table_privilege('orders_runtime','srijika_meta.migrations','INSERT,UPDATE,DELETE') AS history,
      has_table_privilege('orders_runtime','srijika_data.orders','UPDATE') AS dml
  `);
  expect(rights.rows).toEqual([{ ddl: false, history: false, dml: true }]);
}

async function withReader(
  root: string,
  reader: string,
  run: (rows: () => Promise<unknown>) => Promise<void>,
) {
  const { model, diagnostics } = await inspectBackend(root);
  expect(diagnostics).toEqual([]);
  if (!model) throw new Error('Missing Orders resource.');
  vi.stubEnv('DATABASE_URL', reader);
  vi.stubEnv('MIGRATION_DATABASE_URL', undefined);
  try {
    const service = await createBackendHttpApp(root, model, {
      authenticate: () => 'reader',
      policies: { reader: ({ actor }) => (actor === 'reader' ? {} : false) },
    });
    try {
      await run(async () => {
        const response = await service.app.request('/api/orders');
        expect(response.status).toBe(200);
        return ((await response.json()) as { data: unknown }).data;
      });
    } finally {
      await service.close();
    }
  } finally {
    vi.unstubAllEnvs();
  }
}

async function sessions(db: Client) {
  const result = await db.query<{ pid: number; blocked: boolean; asleep: boolean; idle: boolean }>(`
    SELECT pid, pg_backend_pid() = ANY(pg_blocking_pids(pid)) AS blocked,
      wait_event='PgSleep' AS asleep, state='idle' AND xact_start IS NULL AS idle
    FROM pg_stat_activity WHERE usename='orders_runtime'
  `);
  return result.rows;
}

async function exercise(
  native: Verifier,
  admin: Client,
  read: () => Promise<unknown>,
  language: 'Rust' | 'Go',
  extra: string[],
) {
  let expected = inserted;
  async function compare(step: string) {
    const rows = await native.read(step);
    expect(rows, step).toEqual([expected]);
    expect(await read(), step).toEqual(rows);
  }
  for (const step of [
    'create',
    'unique',
    'foreign',
    'rollback',
    'invalid',
    'duplicate',
    'commit',
    'pool',
    ...extra,
  ]) {
    native.send(step);
    await compare(step);
  }
  await admin.query('BEGIN');
  try {
    await admin.query('UPDATE srijika_data.orders SET amount=41');
    native.send('lock');
    await vi.waitFor(
      async () => {
        await admin.query('SELECT pg_stat_clear_snapshot()');
        expect((await sessions(admin)).some((row) => row.blocked)).toBe(true);
      },
      { interval: 20, timeout: 2000 },
    );
    await admin.query('COMMIT');
  } catch (error) {
    await admin.query('ROLLBACK');
    throw error;
  }
  expected = { ...inserted, amount: 42 };
  await compare('lock');
  for (const step of ['abort', 'timeout']) {
    native.send(step);
    let pid: number | undefined;
    await vi.waitFor(
      async () => {
        pid = (await sessions(admin)).find((row) => row.asleep)?.pid;
        expect(pid).toBeDefined();
      },
      { interval: 20, timeout: 2000 },
    );
    if (step === 'abort') native.send('cancel');
    await compare(step);
    await vi.waitFor(
      async () => {
        const active = await sessions(admin);
        expect(active).toHaveLength(1);
        if (language === 'Rust') expect(active[0]?.pid).not.toBe(pid);
        expect(active[0]?.asleep).not.toBe(true);
        expect(active[0]?.idle).toBe(true);
      },
      { interval: 20, timeout: 1500 },
    );
    native.send('pool');
    await compare('pool after ' + step);
  }
}

export async function verifyStorage(
  language: 'Rust' | 'Go',
  bin: string,
  build: (work: string) => Promise<string>,
  prepareExtra?: (admin: Client, binary: string, runtime: string) => Promise<string[]>,
) {
  const work = await realpath(await mkdtemp(join(tmpdir(), language.toLowerCase() + '-pg-')));
  onTestFinished(() => rm(work, { recursive: true, force: true }));
  const root = join(work, 'api');
  const binary = await build(work);
  await withPostgres(work, bin, async ({ admin, url, runtime, reader }) => {
    await prepare(root, admin, url);
    const extra = prepareExtra ? await prepareExtra(admin, binary, runtime) : [];
    const history = await readMigrations(root);
    const checksum = history[0]!.checksum;
    const recorded = async () =>
      (
        await admin.query<{ id: string; checksum: string }>(
          'SELECT id,checksum FROM srijika_meta.migrations ORDER BY id',
        )
      ).rows;
    expect(await recorded()).toEqual([{ id: '000001', checksum }]);
    await withReader(root, reader, async (read) => {
      expect(await read()).toEqual([]);
      await withVerifier(language, binary, runtime, checksum, (native) =>
        exercise(native, admin, read, language, extra),
      );
    });
    await vi.waitFor(async () => expect(await sessions(admin)).toEqual([]));
    expect(await recorded()).toEqual([{ id: '000001', checksum }]);
    expect(await readMigrations(root)).toEqual(history);
    expect((await planBackendMigration(root, { dryRun: true })).id).toBeNull();
  });
}
