import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import {
  appendFile,
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  rm,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Client } from 'pg';
import { expect, it, onTestFinished, vi } from 'vitest';
import { startBackendAdapter } from '../src/backend/adapter.js';
import { initializeBackend } from '../src/backend/database.js';
import { createHonoHost } from '../src/backend/http.js';
import {
  planBackendMigration,
  readMigrations,
  runBackendMigrations,
  verifyBackendRuntime,
} from '../src/backend/migrations.js';
import { planDatabase } from '../src/backend/postgres-plan.js';

const exec = promisify(execFile);
const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];

function orders(name = 'note', code = 'text', extra = '') {
  return `export default {
    id: 'orders',
    fields: {
      id: { type: 'uuid', primary: true },
      ${name}: { type: 'text', required: true, unique: true },
      ${code ? "code: { type: '" + code + "' }," : ''}
      ${extra}
    },
    operations: { read: { policy: 'staff' } },
  };`;
}

function access(file: string) {
  return {
    policies: { staff: { file, symbol: 'staff' } },
    providers: { authenticate: { file, symbol: 'authenticate' } },
  };
}

async function project(declaration = orders()) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'sj-history-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  await initializeBackend(root, 'postgres');
  const source = join(root, 'src/features/orders/orders.resource.ts');
  const extra = join(root, 'src/features/receipts/receipts.resource.ts');
  const history = join(root, 'migrations/srijika');
  const ts = 'src/shared/access/index.ts';
  const rust = 'src/shared/access/mod.rs';
  const targets = { typescript: access(ts), rust: access(rust) };
  await Promise.all(
    ['src/features/orders', 'src/features/receipts', 'src/shared/access'].map((path) =>
      mkdir(join(root, path), { recursive: true }),
    ),
  );
  await Promise.all([
    writeFile(source, declaration),
    writeFile(
      extra,
      "export default { id: 'receipts', fields: { id: { type: 'uuid', primary: true } }, operations: {} };",
    ),
    writeFile(
      join(root, ts),
      'export function staff() { return false; }\nexport function authenticate() { return null; }\n',
    ),
    writeFile(
      join(root, rust),
      'pub fn staff() -> bool { false }\npub fn authenticate() -> Option<()> { None }\n',
    ),
    writeFile(join(root, 'srijika.bindings.json'), JSON.stringify({ version: 1, targets })),
  ]);
  return { root, source, extra, history };
}

it('publishes one shared history entry when different targets plan concurrently', async () => {
  const { root, history } = await project();
  await expect(planBackendMigration(root, { target: 'python', dryRun: true })).rejects.toThrow(
    /python/i,
  );
  const preview = await planBackendMigration(root, { target: 'rust', dryRun: true });
  expect(preview).toEqual(await planBackendMigration(root, { target: 'typescript', dryRun: true }));
  expect(existsSync(history)).toBe(false);
  const attempts = await Promise.allSettled([
    planBackendMigration(root, { target: 'typescript' }),
    planBackendMigration(root, { target: 'rust' }),
  ]);
  const created = attempts.flatMap((r) =>
    r.status === 'fulfilled' && r.value.id ? [r.value] : [],
  );
  expect(created).toEqual([preview]);
  expect(await readdir(history)).toEqual(['000001']);
  const first = await readMigrations(root);
  expect(first[0]?.sql).toBe(preview.sql);
  expect((await planBackendMigration(root, { target: 'rust' })).id).toBeNull();
  expect(await readMigrations(root)).toEqual(first);
});

it('leaves foreign keys and input snapshots intact when schema keys are reordered', () => {
  const id = { type: 'uuid', primary: true } as const;
  const before = {
    orders: { id },
    receipts: { id, order_id: { type: 'uuid', references: 'orders.id' } },
  } as const;
  const after = {
    receipts: { order_id: { references: 'orders.id', type: 'uuid' }, id },
    orders: { id },
  } as const;
  const original = structuredClone([before, after]);
  expect(planDatabase(before, after)).toEqual({ sql: [], warnings: [] });
  expect([before, after]).toEqual(original);
});

async function populated(declaration?: string) {
  const fixture = await project(declaration);
  const { root } = fixture;
  const data = join(root, 'pg');
  const ctl = join(bin!, 'pg_ctl');
  const url = 'postgresql://postgres@/postgres?host=' + encodeURIComponent(data);
  const reader = url.replace('postgres@', 'shop_reader@');
  const db = new Client({ connectionString: url });
  onTestFinished(async () => {
    vi.unstubAllEnvs();
    try {
      await db.end();
    } finally {
      if (existsSync(join(data, 'postmaster.pid'))) await exec(ctl, ['-D', data, '-w', 'stop']);
    }
  });
  await exec(join(bin!, 'initdb'), ['-D', data, '-U', 'postgres', '-A', 'trust', '--no-locale']);
  await exec(ctl, [
    '-D',
    data,
    '-l',
    join(root, 'pg.log'),
    '-o',
    "-c listen_addresses='' -k .",
    '-w',
    'start',
  ]);
  await db.connect();
  await planBackendMigration(root, { target: 'typescript' });
  await runBackendMigrations(root, 'apply', url);
  await db.query(`
    INSERT INTO srijika_data.orders(note,code) VALUES ('Lunch','not numeric');
    INSERT INTO srijika_data.receipts DEFAULT VALUES;
    CREATE INDEX orders_by_note ON srijika_data.orders(lower(note));
    CREATE ROLE shop_reader LOGIN;
    ALTER ROLE shop_reader SET default_transaction_read_only = on;
    GRANT USAGE ON SCHEMA srijika_data, srijika_meta TO shop_reader;
    GRANT SELECT ON ALL TABLES IN SCHEMA srijika_data TO shop_reader;
    GRANT SELECT ON srijika_meta.migrations TO shop_reader;
  `);
  vi.stubEnv('DATABASE_URL', reader);
  vi.stubEnv('MIGRATION_DATABASE_URL', url.replace('postgres@', 'absent_role@'));
  return { ...fixture, db, url, reader };
}

async function snapshot(db: Client) {
  const orders = await db.query('SELECT * FROM srijika_data.orders');
  const history = await db.query('SELECT id, checksum FROM srijika_meta.migrations ORDER BY id');
  const constraints = await db.query(`
    SELECT oid, conname, pg_get_constraintdef(oid) AS definition FROM pg_constraint
    WHERE conrelid = 'srijika_data.orders'::regclass ORDER BY conname
  `);
  const indexes = await db.query(`
    SELECT indexrelid, pg_get_indexdef(indexrelid) AS definition FROM pg_index
    WHERE indrelid = 'srijika_data.orders'::regclass ORDER BY indexrelid
  `);
  return {
    orders: orders.rows,
    history: history.rows,
    constraints: constraints.rows,
    indexes: indexes.rows,
  };
}

it.skipIf(!bin)(
  'verifies a populated TypeScript to Rust round trip as a read-only runtime',
  async () => {
    const { root, db, reader, history } = await populated();
    const runtime = new Client({ connectionString: reader });
    await runtime.connect();
    try {
      const access = await runtime.query(`
      SELECT current_setting('transaction_read_only') AS mode,
        has_schema_privilege('srijika_data', 'CREATE') AS ddl,
        has_table_privilege('srijika_meta.migrations', 'INSERT') AS record,
        has_table_privilege('srijika_data.orders', 'UPDATE') AS edit
    `);
      expect(access.rows).toEqual([{ mode: 'on', ddl: false, record: false, edit: false }]);
    } finally {
      await runtime.end();
    }
    const before = await snapshot(db);
    expect(before.indexes).toHaveLength(3);
    expect(before.orders).toMatchObject([{ note: 'Lunch', code: 'not numeric' }]);
    const local = await readMigrations(root);
    expect(before.history).toEqual([{ id: '000001', checksum: local[0]!.checksum }]);
    for (const target of ['typescript', 'rust', 'typescript'] as const) {
      expect(await planBackendMigration(root, { target })).toMatchObject({
        id: null,
        sql: '',
        warnings: [],
      });
      expect(await verifyBackendRuntime(root, target)).toEqual({
        verified: true,
        applied: ['000001'],
      });
      expect(await snapshot(db)).toEqual(before);
      expect(await readMigrations(root)).toEqual(local);
    }
    await db.query('REVOKE SELECT ON srijika_data.receipts FROM shop_reader');
    await expect(verifyBackendRuntime(root, 'rust')).rejects.toThrow(/drift|permission|access/i);
    await db.query('GRANT SELECT ON srijika_data.receipts TO shop_reader');
    await db.query('ALTER TABLE srijika_data.orders RENAME COLUMN note TO unexpected');
    await expect(verifyBackendRuntime(root, 'rust')).rejects.toThrow(/drift|schema|column/i);
    await db.query('ALTER TABLE srijika_data.orders RENAME COLUMN unexpected TO note');
    expect(await verifyBackendRuntime(root, 'rust', reader)).toMatchObject({ verified: true });
    await appendFile(join(history, '000001/up.sql'), '-- edited after apply\n');
    await expect(verifyBackendRuntime(root, 'typescript')).rejects.toThrow(/checksum|history/i);
    expect(await snapshot(db)).toEqual(before);
  },
  30000,
);

it.skipIf(!bin).each([true, false])(
  'keeps the original PostgreSQL history when the primary required flag was explicit=%s',
  async (wasExplicit) => {
    const implicit = orders();
    const explicit = implicit.replace('primary: true', 'primary: true, required: true');
    const { root, db, source } = await populated(wasExplicit ? explicit : implicit);
    const original = await readMigrations(root);
    const before = await snapshot(db);
    const current = wasExplicit ? implicit : explicit;
    await writeFile(source, current);
    expect((await planBackendMigration(root, { target: 'rust' })).id).toBeNull();
    expect(await verifyBackendRuntime(root, 'rust')).toEqual({
      verified: true,
      applied: ['000001'],
    });
    const bindings = { authenticate: () => 'staff', policies: { staff: () => ({}) } };
    const service = await startBackendAdapter(root, bindings, createHonoHost().adapter);
    await service.close();

    await writeFile(source, current.replace('required: true, unique: true', 'unique: true'));
    const plan = await planBackendMigration(root, { dryRun: true });
    expect(plan.sql).toContain('ALTER COLUMN "note" DROP NOT NULL');
    await expect(verifyBackendRuntime(root)).rejects.toThrow(/schema drift/i);
    expect(await snapshot(db)).toEqual(before);
    expect(await readMigrations(root)).toEqual(original);
  },
  30000,
);

async function review(root: string, url: string) {
  const { reviewId } = await runBackendMigrations(root, 'inspect', url);
  if (!reviewId) throw new Error('Expected an explicit review ID for a destructive migration.');
  return reviewId;
}

it.skipIf(!bin)(
  'retains rows through a Rust-planned rename and rolls back a failing reviewed conversion',
  async () => {
    const { root, db, url, source } = await populated();
    const { adapter } = createHonoHost();
    const begin = vi.spyOn(adapter, 'start');
    const bindings = { authenticate: () => 'staff', policies: { staff: () => ({}) } };
    await writeFile(source, orders('message'));
    await expect(verifyBackendRuntime(root, 'rust')).rejects.toThrow(/schema|migration|plan/i);
    const rename = await planBackendMigration(root, {
      target: 'rust',
      rename: 'orders.note=message',
    });
    expect(rename.sql).toContain('RENAME COLUMN');
    await expect(verifyBackendRuntime(root, 'typescript')).rejects.toThrow(
      /pending|outstanding|unapplied/i,
    );
    await expect(startBackendAdapter(root, bindings, adapter)).rejects.toThrow(
      /pending|outstanding|unapplied/i,
    );
    expect(begin).not.toHaveBeenCalled();
    expect((await runBackendMigrations(root, 'inspect', url)).pending).toEqual(['000002']);
    await runBackendMigrations(root, 'apply', url);
    const api = await startBackendAdapter(root, bindings, adapter);
    await api.close();
    expect(begin).toHaveBeenCalledOnce();
    expect((await db.query('SELECT message FROM srijika_data.orders')).rows).toEqual([
      { message: 'Lunch' },
    ]);
    expect(await verifyBackendRuntime(root, 'typescript')).toMatchObject({
      applied: ['000001', '000002'],
    });

    await writeFile(source, orders('message', 'integer', "added: { type: 'text' },"));
    const conversion = await planBackendMigration(root, { target: 'rust' });
    expect(conversion.sql).toMatch(/ADD COLUMN "added".*ALTER COLUMN "code" TYPE integer/s);
    const decision = await review(root, url);
    const before = await snapshot(db);
    await expect(runBackendMigrations(root, 'apply', url)).rejects.toThrow(/review/i);
    await expect(runBackendMigrations(root, 'apply', url, { review: decision })).rejects.toThrow(
      /22P02/,
    );
    expect(await snapshot(db)).toEqual(before);
    expect((await runBackendMigrations(root, 'inspect', url)).pending).toEqual(['000003']);
    await db.query("UPDATE srijika_data.orders SET code='009'");
    await runBackendMigrations(root, 'apply', url, { review: decision });
    expect((await db.query('SELECT message,code FROM srijika_data.orders')).rows).toEqual([
      { message: 'Lunch', code: 9 },
    ]);
    expect((await planBackendMigration(root, { target: 'typescript' })).id).toBeNull();
    expect(await verifyBackendRuntime(root)).toMatchObject({ verified: true });
  },
  30000,
);

it.skipIf(!bin)(
  'binds destructive reviews to exact pending scripts and protects dropped tables and columns',
  async () => {
    const { root, db, source, extra, history, url } = await populated();
    await unlink(extra);
    await planBackendMigration(root, { target: 'rust' });
    const original = await review(root, url);
    await expect(runBackendMigrations(root, 'apply', url)).rejects.toThrow(/review/i);
    await appendFile(join(history, '000002/up.sql'), '-- revised migration\n');
    await expect(runBackendMigrations(root, 'apply', url, { review: original })).rejects.toThrow(
      /review/i,
    );
    expect((await db.query('SELECT id FROM srijika_data.receipts')).rows).toHaveLength(1);
    const drop = await review(root, url);
    expect(drop).not.toBe(original);
    await runBackendMigrations(root, 'apply', url, { review: drop });
    await writeFile(source, orders('note', ''));
    await planBackendMigration(root, { target: 'typescript' });
    const remove = await review(root, url);
    await expect(runBackendMigrations(root, 'apply', url, { review: drop })).rejects.toThrow(
      /review/i,
    );
    expect((await db.query('SELECT code FROM srijika_data.orders')).rows).toEqual([
      { code: 'not numeric' },
    ]);
    await runBackendMigrations(root, 'apply', url, { review: remove });
    expect((await db.query('SELECT note FROM srijika_data.orders')).rows).toEqual([
      { note: 'Lunch' },
    ]);
    expect(await verifyBackendRuntime(root, 'rust')).toMatchObject({ verified: true });
  },
  30000,
);
