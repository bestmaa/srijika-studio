import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Client } from 'pg';
import { beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { initializeBackend } from '../src/backend/database.js';
import { planBackendMigration, runBackendMigrations } from '../src/backend/migrations.js';
import { discoverBackendDatabase } from '../src/backend/postgres-discovery.js';

const exec = promisify(execFile);
const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];
const selection = { schemas: ['legacy'] };
const mapped = { ...selection, map: 'mapping.json' };
const orders = {
  schema: 'legacy',
  table: 'Sales Orders',
  resource: 'orders',
  fields: { id: 'Order ID', note: 'Note' },
};
const baseline = 'migrations/srijika.baseline.json';
const marker = 'do-not-export-';
const password = randomUUID();
const seed = `
  CREATE SCHEMA legacy;
  CREATE TABLE legacy.customers (id uuid PRIMARY KEY DEFAULT gen_random_uuid());
  CREATE TABLE legacy."Sales Orders" (
    "Order ID" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    customer uuid REFERENCES legacy.customers(id),
    "Note" text NOT NULL DEFAULT 'do-not-export-default',
    details jsonb,
    unsupported numeric(18,4),
    normalized text GENERATED ALWAYS AS (lower("Note")) STORED,
    CHECK ("Note" <> 'do-not-export-check')
  );
  CREATE INDEX recent ON legacy."Sales Orders" (customer, "Note")
    WHERE "Note" <> 'do-not-export-predicate';
  CREATE INDEX normalized_order ON legacy."Sales Orders" (lower("Note"));
  WITH buyer AS (INSERT INTO legacy.customers DEFAULT VALUES RETURNING id)
    INSERT INTO legacy."Sales Orders" (customer, "Note", details)
    SELECT id, 'do-not-export-row', '{"hidden":"do-not-export-json"}' FROM buyer;
  CREATE TABLE legacy.sales_orders (id uuid PRIMARY KEY);
  CREATE TABLE legacy.lines (line integer, parent uuid, PRIMARY KEY (parent,line));
  INSERT INTO legacy.lines SELECT 1, "Order ID" FROM legacy."Sales Orders";
  CREATE VIEW legacy.recent_orders AS SELECT "Note" FROM legacy."Sales Orders"
    WHERE "Note" <> 'do-not-export-view';
  CREATE TABLE legacy.restricted (id uuid PRIMARY KEY, label text);
  ALTER TABLE legacy.restricted ENABLE ROW LEVEL SECURITY;
  CREATE POLICY members ON legacy.restricted USING (label <> 'do-not-export-policy');
  CREATE TABLE legacy.audited (id uuid PRIMARY KEY);
  CREATE FUNCTION legacy.on_change() RETURNS trigger LANGUAGE plpgsql AS
    $$ BEGIN RETURN NEW; END $$;
  CREATE TRIGGER stamp BEFORE INSERT ON legacy.audited
    FOR EACH ROW EXECUTE FUNCTION legacy.on_change('do-not-export-trigger');
  CREATE TABLE public.unselected (label text);
  INSERT INTO public.unselected VALUES ('do-not-export-unknown');
  CREATE ROLE discovery_reader LOGIN;
  ALTER ROLE discovery_reader SET default_transaction_read_only = on;
  GRANT USAGE ON SCHEMA legacy TO discovery_reader;
  GRANT SELECT ON ALL TABLES IN SCHEMA legacy TO discovery_reader;
`;

function redacted(report: unknown) {
  const serialized = JSON.stringify(report);
  expect(
    serialized.includes(marker) ||
      serialized.includes(password) ||
      serialized.includes('postgresql://'),
  ).toBe(false);
}

async function api(url: string) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'sj-map-')));
  onTestFinished(async () => {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  });
  await initializeBackend(root, 'postgres');
  vi.stubEnv('DATABASE_URL', url);
  vi.stubEnv('MIGRATION_DATABASE_URL', url.replace('discovery_reader', 'invalid_migration_role'));
  async function writeMap(...resources: unknown[]) {
    await writeFile(join(root, mapped.map), JSON.stringify({ version: 1, resources }));
  }
  async function preview() {
    const report = await discoverBackendDatabase(root, mapped);
    redacted(report);
    if (typeof report.reviewId !== 'string') throw new Error('Expected a review ID');
    return { ...report, reviewId: report.reviewId };
  }
  return { root, writeMap, preview, saved: join(root, baseline) };
}

async function addManagedOrders(root: string) {
  const feature = join(root, 'src/features/orders');
  await mkdir(feature);
  await writeFile(
    join(feature, 'orders.resource.ts'),
    "export default {id:'orders',fields:{id:{type:'uuid',primary:true}},operations:{}};",
  );
}

it('rejects unsafe schema names, files and malformed mapping JSON without opening a connection', async () => {
  const { root, writeMap, saved } = await api('invalid');
  for (const schemas of [
    [],
    ['legacy', 'legacy'],
    ['pg_catalog'],
    ['srijika_data'],
    ['srijika_meta'],
    ['information_schema'],
  ])
    await expect(discoverBackendDatabase(root, { schemas })).rejects.toThrow(/schema/i);
  for (const map of ['../config.json', '/tmp/mapping.json', 'mapping.ts'])
    await expect(discoverBackendDatabase(root, { ...selection, map })).rejects.toThrow(
      /project-relative/i,
    );
  await writeMap({ ...orders, unrecognized: true });
  await expect(discoverBackendDatabase(root, mapped)).rejects.toThrow(/mapping/i);
  await writeFile(join(root, mapped.map), marker);
  await expect(discoverBackendDatabase(root, mapped)).rejects.toThrow(
    /^Expected valid JSON in the mapping or baseline file\.$/,
  );
  expect(existsSync(saved)).toBe(false);
});

describe.skipIf(!bin)('read-only PostgreSQL adoption', () => {
  let admin: Client;
  let url: string;
  let data: string;
  beforeAll(async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'sj-legacy-')));
    data = join(root, 'data');
    const ctl = join(bin!, 'pg_ctl');
    async function release() {
      try {
        await admin?.end();
      } finally {
        if (existsSync(join(data, 'postmaster.pid'))) await exec(ctl, ['-D', data, '-w', 'stop']);
        await rm(root, { recursive: true, force: true });
      }
    }
    try {
      await exec(join(bin!, 'initdb'), [
        '-D',
        data,
        '-U',
        'postgres',
        '-A',
        'trust',
        '--no-locale',
      ]);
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
      admin = new Client({ user: 'postgres', host: data, database: 'postgres' });
      await admin.connect();
      await admin.query(seed);
      url =
        'postgresql://discovery_reader:' + password + '@/postgres?host=' + encodeURIComponent(data);
      return release;
    } catch (error) {
      await release();
      throw error;
    }
  }, 30000);

  async function snapshot() {
    const { stdout } = await exec(join(bin!, 'pg_dump'), [
      '-h',
      data,
      '-U',
      'postgres',
      '-d',
      'postgres',
    ]);
    // New pg_dump versions randomize the restrict key per invocation.
    const dump = stdout.replace(/^\\(?:un)?restrict .+$/gm, '');
    return createHash('sha256').update(dump).digest('hex');
  }

  it('describes only selected metadata and reports unsupported or ambiguous objects', async () => {
    const { root } = await api(url);
    const runtime = new Client({ connectionString: url });
    await runtime.connect();
    try {
      const grants = await runtime.query(
        "SELECT current_setting('transaction_read_only') AS mode, has_schema_privilege('legacy','CREATE') AS ddl, has_table_privilege('legacy.\"Sales Orders\"','UPDATE') AS edit",
      );
      expect(grants.rows).toEqual([{ mode: 'on', ddl: false, edit: false }]);
    } finally {
      await runtime.end();
    }
    const before = await snapshot();
    const files = await readdir(root, { recursive: true });
    const report = await discoverBackendDatabase(root, selection);
    redacted(report);
    const tables = report.tables;
    expect(tables.every((table) => table.schema === 'legacy')).toBe(true);
    expect(tables.map((table) => table.name).sort()).toEqual([
      'Sales Orders',
      'audited',
      'customers',
      'lines',
      'recent_orders',
      'restricted',
      'sales_orders',
    ]);
    const sales = tables.find((table) => table.name === 'Sales Orders')!;
    expect(sales.primary).toEqual(['Order ID']);
    expect(sales.columns).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'Order ID', scalar: 'uuid', default: 'uuid' }),
        expect.objectContaining({ name: 'Note', required: true, default: 'expression' }),
        expect.objectContaining({ name: 'details', scalar: 'jsonb' }),
        expect.objectContaining({ name: 'normalized', generated: true }),
      ]),
    );
    expect(sales.constraints).toContainEqual(
      expect.objectContaining({
        kind: 'foreign',
        columns: ['customer'],
        references: { schema: 'legacy', table: 'customers', columns: ['id'] },
      }),
    );
    expect(sales.indexes).toContainEqual(
      expect.objectContaining({ name: 'recent', columns: ['customer', 'Note'], partial: true }),
    );
    expect(sales.indexes).toContainEqual(
      expect.objectContaining({ name: 'normalized_order', expression: true }),
    );
    const issues = sales.issues.join(' ');
    expect(issues).toMatch(/ambiguous/i);
    expect(issues).toMatch(/unsupported.*unsupported/i);
    expect(issues).toMatch(/generated.*normalized/i);
    expect(tables.find((t) => t.name === 'lines')).toMatchObject({
      primary: ['parent', 'line'],
      issues: [],
    });
    expect(tables.find((t) => t.name === 'recent_orders')?.kind).toBe('view');
    expect(tables.find((t) => t.name === 'restricted')).toMatchObject({
      policies: ['members'],
      rowSecurity: true,
    });
    expect(tables.find((t) => t.name === 'audited')?.triggers).toEqual(['stamp']);
    const explicit = await discoverBackendDatabase(root, selection, url);
    redacted(explicit);
    expect(explicit).toEqual(report);
    expect(await readdir(root, { recursive: true })).toEqual(files);
    expect(await snapshot()).toBe(before);
  });

  it('adopts ordered composite keys with exact external types and checks every key component', async () => {
    const { root, writeMap, preview, saved } = await api(url);
    await admin.query(`
      CREATE TABLE legacy.logs (
        record bigint, tenant uuid, data jsonb, payload bytea, tags text[], ids bigint[],
        docs jsonb[], chunks bytea[], flags boolean[], refs uuid[], counts integer[],
        times timestamptz[], unsupported numeric[], PRIMARY KEY (tenant, record)
      );
      INSERT INTO legacy.logs (record, tenant, data) SELECT 9223372036854775807,
        "Order ID", details FROM legacy."Sales Orders";
      GRANT SELECT ON legacy.logs TO discovery_reader;
    `);
    try {
      const before = await snapshot();
      const source = { schema: 'legacy', table: 'logs', resource: 'logs' };
      const fields = {
        amount: 'record',
        owner: 'tenant',
        data: 'data',
        payload: 'payload',
        tags: 'tags',
        ids: 'ids',
        docs: 'docs',
        chunks: 'chunks',
        flags: 'flags',
        refs: 'refs',
        counts: 'counts',
        times: 'times',
      };
      for (const incomplete of [{ id: 'record' }, { id: 'tenant' }]) {
        await writeMap({ ...source, fields: incomplete });
        await expect(preview()).rejects.toThrow(/composite/i);
      }
      await writeMap({ ...source, fields: { ...fields, custom: 'unsupported' } });
      await expect(preview()).rejects.toThrow(/unsupported/i);
      await writeMap({ ...source, fields, expose: ['tags'] });
      const report = await preview();
      const resource = report.resources![0]!;
      expect(resource.primaryKey).toEqual(['owner', 'amount']);
      expect(resource.fields.filter((f) => f.primary).map((f) => f.name)).toEqual([
        'amount',
        'owner',
      ]);
      expect(resource.fields.filter((f) => !f.private).map((f) => f.name)).toEqual(['tags']);
      expect(Object.fromEntries(resource.fields.map((f) => [f.name, f.type]))).toEqual({
        amount: 'bigint',
        owner: 'uuid',
        data: 'jsonb',
        payload: 'bytea',
        tags: 'text[]',
        ids: 'bigint[]',
        docs: 'jsonb[]',
        chunks: 'bytea[]',
        flags: 'boolean[]',
        refs: 'uuid[]',
        counts: 'integer[]',
        times: 'timestamp[]',
      });
      await discoverBackendDatabase(root, { ...mapped, adopt: report.reviewId });
      expect(JSON.parse(await readFile(saved, 'utf8'))).toMatchObject({
        resources: [{ primaryKey: ['owner', 'amount'] }],
      });
      await expect(discoverBackendDatabase(root, { verify: true })).resolves.toMatchObject({
        verified: true,
        reviewId: report.reviewId,
      });
      expect(await snapshot()).toBe(before);
      await admin.query(
        'ALTER TABLE legacy.logs DROP CONSTRAINT logs_pkey, ADD PRIMARY KEY(record,tenant)',
      );
      await expect(discoverBackendDatabase(root, { verify: true })).rejects.toThrow(/drift/i);
    } finally {
      await admin.query('DROP TABLE legacy.logs');
    }
  });

  it('maps a bigint key to id and rejects missing, generated or unsupported keys', async () => {
    const { writeMap, preview } = await api(url);
    await admin.query(`
      CREATE TABLE legacy.keys (key bigint PRIMARY KEY);
      GRANT SELECT ON legacy.keys TO discovery_reader;
    `);
    try {
      const source = { schema: 'legacy', table: 'keys', resource: 'events' };
      await writeMap({ ...source, fields: { alias: 'key' } });
      await expect(preview()).rejects.toThrow(/primary/i);
      await writeMap({ ...source, fields: { id: 'key' } });
      const report = await preview();
      expect(report.resources![0]!.fields).toEqual([
        { name: 'id', column: 'key', type: 'bigint', primary: true, private: true, required: true },
      ]);
      await admin.query('ALTER TABLE legacy.keys DROP CONSTRAINT keys_pkey');
      await expect(preview()).rejects.toThrow(/primary/i);
      await admin.query(
        'ALTER TABLE legacy.keys ALTER COLUMN key ADD GENERATED ALWAYS AS IDENTITY, ADD PRIMARY KEY(key)',
      );
      await expect(preview()).rejects.toThrow(/generated|primary/i);
      await admin.query(
        'ALTER TABLE legacy.keys ALTER COLUMN key DROP IDENTITY; ALTER TABLE legacy.keys ALTER COLUMN key TYPE numeric',
      );
      await expect(preview()).rejects.toThrow(/unsupported|primary/i);
    } finally {
      await admin.query('DROP TABLE legacy.keys');
    }
  });

  it('keeps partial mappings private, requires review, and saves just the selected baseline once', async () => {
    const { root, writeMap, preview, saved } = await api(url);
    const before = await snapshot();
    await writeMap(orders);
    const first = await preview();
    expect(first).toMatchObject({
      resources: [
        {
          resource: 'orders',
          fields: [
            { name: 'id', column: 'Order ID', private: true, primary: true },
            { name: 'note', column: 'Note', type: 'text', required: true, private: true },
          ],
        },
      ],
    });
    await writeMap({ ...orders, expose: ['note'] });
    const review = await preview();
    expect(review.reviewId).not.toEqual(first.reviewId);
    expect(review).toMatchObject({
      resources: [
        {
          fields: [
            { name: 'id', private: true },
            { name: 'note', private: false },
          ],
        },
      ],
    });
    await expect(
      discoverBackendDatabase(root, { ...mapped, adopt: first.reviewId }),
    ).rejects.toThrow(/review|stale/i);
    expect(existsSync(saved)).toBe(false);
    const files = await readdir(root, { recursive: true });
    const adopt = { ...mapped, adopt: review.reviewId };
    const result = await discoverBackendDatabase(root, adopt);
    expect(result).toMatchObject({ adopted: true });
    redacted(result);
    expect(
      (await readdir(root, { recursive: true })).filter((p) => !files.includes(p)).sort(),
    ).toEqual(['migrations', baseline]);
    const source = await readFile(saved, 'utf8');
    redacted(source);
    expect(source).not.toMatch(/recent_orders|details|normalized|unselected/);
    expect(JSON.parse(source)).toMatchObject({
      resources: [
        {
          resource: 'orders',
          fields: [
            { name: 'id', private: true },
            { name: 'note', private: false },
          ],
        },
      ],
    });
    await expect(discoverBackendDatabase(root, adopt)).rejects.toThrow(
      /exists|overwrite|baseline/i,
    );
    expect(await readFile(saved, 'utf8')).toBe(source);
    await rm(join(root, mapped.map));
    const verified = await discoverBackendDatabase(root, { verify: true });
    expect(verified).toMatchObject({
      verified: true,
      tables: [{ schema: 'legacy', name: 'Sales Orders' }],
    });
    redacted(verified);
    const edited = source.replace('"private": true', '"private": false');
    await writeFile(saved, edited);
    await expect(discoverBackendDatabase(root, { verify: true })).rejects.toThrow(
      /edited|invalid/i,
    );
    expect(await readFile(saved, 'utf8')).toBe(edited);
    expect(await snapshot()).toBe(before);
  });

  it('permits just one concurrent adoption and retains a complete, verifiable baseline', async () => {
    const { root, writeMap, preview, saved } = await api(url);
    await writeMap(orders);
    const { reviewId } = await preview();
    const adopt = () => discoverBackendDatabase(root, { ...mapped, adopt: reviewId });
    const results = await Promise.allSettled([adopt(), adopt()]);
    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await readdir(join(root, 'migrations'))).toEqual(['srijika.baseline.json']);
    expect(JSON.parse(await readFile(saved, 'utf8'))).toMatchObject({ reviewId });
    await expect(discoverBackendDatabase(root, { verify: true })).resolves.toMatchObject({
      reviewId,
      verified: true,
    });
  });

  it('rejects stale approvals and tracks only the adopted table during verification', async () => {
    const { root, writeMap, preview, saved } = await api(url);
    await writeMap(orders);
    const first = await preview();
    await admin.query('CREATE INDEX extra_index ON legacy."Sales Orders" ("Note")');
    try {
      await expect(
        discoverBackendDatabase(root, { ...mapped, adopt: first.reviewId }),
      ).rejects.toThrow(/stale|review/i);
      expect(existsSync(saved)).toBe(false);
      const fresh = await preview();
      await discoverBackendDatabase(root, { ...mapped, adopt: fresh.reviewId });
      await admin.query(
        'CREATE INDEX unrelated_index ON legacy.sales_orders(id); CREATE TABLE legacy.unknown (id integer)',
      );
      try {
        await expect(discoverBackendDatabase(root, { verify: true })).resolves.toMatchObject({
          verified: true,
        });
      } finally {
        await admin.query('DROP INDEX legacy.unrelated_index; DROP TABLE legacy.unknown');
      }
    } finally {
      await admin.query('DROP INDEX legacy.extra_index');
    }
    const source = await readFile(saved, 'utf8');
    await expect(discoverBackendDatabase(root, { verify: true })).rejects.toThrow(
      /drift|changed|stale/i,
    );
    expect(await readFile(saved, 'utf8')).toBe(source);
  });

  it('rejects unsupported objects, duplicate ownership and unreviewed exposure', async () => {
    const { writeMap, preview, saved } = await api(url);
    const other = { ...orders, table: 'customers', fields: { id: 'id' } };
    for (const [resources, reason] of [
      [[{ ...orders, table: 'lines' }], /composite/i],
      [[{ ...orders, table: 'recent_orders' }], /ordinary|view/i],
      [[{ ...orders, table: 'restricted' }], /security|polic/i],
      [[{ ...orders, table: 'audited' }], /trigger/i],
      [[{ ...orders, fields: { ...orders.fields, amount: 'unsupported' } }], /unsupported/i],
      [[{ ...orders, fields: { ...orders.fields, derived: 'normalized' } }], /generated/i],
      [[{ ...orders, fields: { ...orders.fields, alias: 'Note' } }], /ambiguous/i],
      [[{ ...orders, expose: ['unknown'] }], /exposure|mapped/i],
      [[{ ...orders, resource: 'constructor' }], /reserved/i],
      [[{ ...orders, fields: { id: 'Note' } }], /primary/i],
      [[orders, other], /ambiguous/i],
      [[orders, { ...orders, resource: 'other' }], /ambiguous/i],
      [[{ ...orders, schema: 'public' }], /unknown|schema/i],
    ] as const) {
      await writeMap(...resources);
      await expect(preview()).rejects.toThrow(reason);
      expect(existsSync(saved)).toBe(false);
    }
  });

  it('blocks a managed resource owner added after a valid review', async () => {
    const { root, writeMap, preview, saved } = await api(url);
    await writeMap(orders);
    const approved = await preview();
    await addManagedOrders(root);
    await expect(
      discoverBackendDatabase(root, { ...mapped, adopt: approved.reviewId }),
    ).rejects.toThrow(/owner|managed|conflict/i);
    expect(existsSync(saved)).toBe(false);
  });

  it('rejects a migration that claims an adopted resource and rechecks migration history on adoption', async () => {
    const { root, writeMap, preview, saved } = await api(url);
    await writeMap(orders);
    const { reviewId } = await preview();
    await discoverBackendDatabase(root, { ...mapped, adopt: reviewId });
    const before = await snapshot();
    await addManagedOrders(root);
    await expect(planBackendMigration(root)).rejects.toThrow(/owner|managed|conflict/i);
    expect(existsSync(join(root, 'migrations/srijika'))).toBe(false);

    const external = await readFile(saved, 'utf8');
    await rm(saved);
    await planBackendMigration(root);
    await rm(join(root, 'src/features/orders/orders.resource.ts'));
    await expect(discoverBackendDatabase(root, { ...mapped, adopt: reviewId })).rejects.toThrow(
      /owner|managed|conflict/i,
    );
    await writeFile(saved, external);
    await expect(runBackendMigrations(root, 'apply', url)).rejects.toThrow(
      /owner|managed|conflict/i,
    );
    expect(await readFile(saved, 'utf8')).toBe(external);
    expect(await snapshot()).toBe(before);
  });
});
