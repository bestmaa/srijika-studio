import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { openServerDatabase, type SqlConnection } from '../src/backend/database.js';
import { readPostgresCatalog } from '../src/backend/postgres-catalog.js';

it('rejects implicit, duplicate, oversized and system schema selections before querying', async () => {
  const unused = vi.fn(() => Promise.reject(new Error('private connection details')));
  const db: SqlConnection = { query: unused, close: unused, script: unused };
  const tooMany = Array.from({ length: 33 }, (_, i) => String(i));
  for (const schemas of [
    [],
    [''],
    ['app', 'app'],
    ['information_schema'],
    ['pg_catalog'],
    ['pg_temp_5'],
    ['a\0b'],
    ['é'.repeat(32)],
    tooMany,
  ]) {
    await expect(readPostgresCatalog(db, schemas)).rejects.toThrow(/schemas/);
  }
  expect(unused).not.toHaveBeenCalled();
  await expect(readPostgresCatalog(db, ['app'])).rejects.toThrow(
    /^PostgreSQL catalog discovery failed\. Check read-only access to all selected schemas and relations\.$/,
  );
});

it('fails on excess relations or metadata instead of returning a truncated selection', async () => {
  const query = vi.fn();
  const db: SqlConnection = { query, close: vi.fn(), script: vi.fn() };
  const relations = Array.from({ length: 513 }, (_, id) => ({ schema: 'app', id, readable: true }));
  query.mockResolvedValueOnce({ rows: relations });
  await expect(readPostgresCatalog(db, ['app'])).rejects.toThrow(/exceeds/);
  query
    .mockResolvedValueOnce({ rows: [relations[0]] })
    .mockResolvedValueOnce({ rows: new Array(10_001) });
  await expect(readPostgresCatalog(db, ['app'])).rejects.toThrow(/exceeds/);
});

const exec = promisify(execFile);
it('preserves prior fingerprints when omitted columns gain support', async () => {
  const base = {
    schema: 'legacy',
    name: 'events',
    kind: 'table',
    partition: false,
    rowSecurity: false,
    inherits: false,
  };
  const column = {
    name: 'metadata',
    type: 'jsonb',
    scalar: null,
    default: 'none',
    required: false,
    generated: false,
  };
  const original = {
    ...base,
    columns: [column],
    primary: [],
    constraints: [],
    indexes: [],
    triggers: [],
    policies: [],
    fingerprint: '',
  };
  const expected = createHash('sha256')
    .update(JSON.stringify([original, ['table', 'field']]))
    .digest('hex');
  const query = vi
    .fn()
    .mockResolvedValueOnce({ rows: [{ ...base, id: 2, readable: true, signature: 'table' }] })
    .mockResolvedValueOnce({
      rows: [{ id: 2, section: 'columns', item: column, signature: 'field' }],
    });
  const tables = await readPostgresCatalog({ query, close: vi.fn(), script: vi.fn() }, ['legacy']);
  expect(tables).toEqual([
    { ...original, columns: [{ ...column, scalar: 'jsonb' }], fingerprint: expected },
  ]);
});

const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];
const legacy = 'Order,s "legacy"';
const fixture = `
  CREATE ROLE private_reader;
  CREATE SCHEMA "Order,s ""legacy""";
  CREATE SCHEMA denied;
  CREATE TABLE denied.private_parent (private_key integer PRIMARY KEY);
  CREATE SCHEMA empty;
  CREATE SCHEMA limited;
  CREATE TABLE limited.visible (id uuid, parent integer,
    CONSTRAINT outside FOREIGN KEY(parent) REFERENCES denied.private_parent(private_key));
  CREATE TABLE limited.partial (id uuid, secret text);
  GRANT USAGE ON SCHEMA empty, limited, "Order,s ""legacy""" TO private_reader;
  GRANT SELECT ON limited.visible TO private_reader;
  GRANT SELECT (id) ON limited.partial TO private_reader;
  CREATE TABLE public."Line items" (ignored int);
  SET search_path TO "Order,s ""legacy""", pg_catalog;
  CREATE DOMAIN "text" AS pg_catalog.text;
  CREATE TABLE customers (region pg_catalog.text, code integer, PRIMARY KEY (code, region));
  CREATE FUNCTION gen_random_uuid() RETURNS uuid LANGUAGE sql AS
    $$ SELECT '00000000-0000-0000-0000-000000000000'::uuid $$;
  CREATE TABLE "Line items" (
    id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
    "Qty" integer NOT NULL, paid boolean, placed timestamptz, alternate uuid DEFAULT gen_random_uuid(),
    note pg_catalog.text DEFAULT 'private_default', region pg_catalog.text, code integer,
    total numeric(8,2), "User type" "text", stamp timestamp, rank integer GENERATED ALWAYS AS IDENTITY,
    doubled integer GENERATED ALWAYS AS ("Qty" * 2) STORED,
    domains "text"[], modified timestamptz(3)[],
    CONSTRAINT buyer FOREIGN KEY (code, region) REFERENCES customers (code, region),
    CONSTRAINT note_check CHECK(note <> 'private_check')
  );
  INSERT INTO "Line items" ("Qty",note) VALUES (3,'private_row');
  CREATE UNIQUE INDEX active_code ON "Line items"(code,region) INCLUDE(paid) WHERE note <> 'private_filter';
  CREATE INDEX folded_note ON "Line items"(lower(note));
  CREATE FUNCTION audit() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'private_body'; END;
  $$;
  CREATE TRIGGER audit_changes AFTER UPDATE ON "Line items" FOR EACH ROW EXECUTE FUNCTION audit('private_argument');
  ALTER TABLE "Line items" ENABLE ROW LEVEL SECURITY;
  CREATE POLICY scoped ON "Line items" FOR SELECT TO private_reader USING(note <> 'private_policy');
  CREATE VIEW summary AS SELECT 'private_view'::pg_catalog.text AS note;
  CREATE MATERIALIZED VIEW cached AS SELECT 'private_cached'::pg_catalog.text AS note WITH NO DATA;
  CREATE TABLE events (id integer) PARTITION BY RANGE(id);
  CREATE TABLE current_events PARTITION OF events FOR VALUES FROM (0) TO (100);
  GRANT SELECT ON ALL TABLES IN SCHEMA "Order,s ""legacy""" TO private_reader;
  RESET search_path;
`;

describe.skipIf(!bin)('PostgreSQL catalog', () => {
  let db: SqlConnection;
  beforeAll(async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'sj-catalog-')));
    const data = join(root, 'pg');
    const ctl = join(bin!, 'pg_ctl');
    async function release() {
      try {
        await db?.close();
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
        '-E',
        'UTF8',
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
      db = await openServerDatabase(
        'postgresql://postgres@/postgres?host=' + encodeURIComponent(data),
      );
      await db.script(fixture);
      return release;
    } catch (error) {
      await release();
      throw error;
    }
  }, 30000);

  async function inspect(schemas = [legacy], selection?: { schema: string; table: string }[]) {
    await db.script(
      'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL ROLE private_reader; SET LOCAL search_path = pg_catalog',
    );
    try {
      return await readPostgresCatalog(db, schemas, selection);
    } finally {
      await db.script('ROLLBACK');
    }
  }

  it('selects exact quoted names in bounded catalog queries without exposing SQL or rows', async () => {
    const query = vi.spyOn(db, 'query');
    try {
      const tables = await inspect(['empty', legacy]);
      expect(query).toHaveBeenCalledTimes(2);
      expect(query.mock.calls[0]?.[1]?.[0]).toEqual(['empty', legacy]);
      for (const [sql] of query.mock.calls) {
        expect(sql).toMatch(/^SELECT /);
        expect(sql).toContain('LIMIT $2');
        expect(sql).not.toMatch(/Order,s|Line items|SELECT \* FROM public/);
      }
      expect(JSON.stringify(tables)).not.toMatch(
        /private_|ignored|gen_random_uuid|RAISE|SELECT |00000000-/,
      );
      expect(tables).toEqual(await inspect([legacy, 'empty']));
      expect(tables.map((table) => [table.schema, table.name, table.kind])).toEqual([
        [legacy, 'Line items', 'table'],
        [legacy, 'cached', 'materialized-view'],
        [legacy, 'current_events', 'table'],
        [legacy, 'customers', 'table'],
        [legacy, 'events', 'partitioned'],
        [legacy, 'summary', 'view'],
      ]);
      expect(tables[2]).toMatchObject({ partition: true, inherits: true });
      expect(tables[4]).toMatchObject({ partition: false, inherits: true });
      expect(tables.every((t) => /^[a-f0-9]{64}$/.test(t.fingerprint))).toBe(true);
    } finally {
      query.mockRestore();
    }
  });

  it('classifies only supported built-ins and distinguishes identity, computed and custom defaults', async () => {
    const [items] = await inspect();
    expect(items!.columns.map((c) => [c.name, c.scalar, c.default, c.generated])).toEqual([
      ['id', 'uuid', 'uuid', false],
      ['Qty', 'integer', 'none', false],
      ['paid', 'boolean', 'none', false],
      ['placed', 'timestamp', 'none', false],
      ['alternate', 'uuid', 'expression', false],
      ['note', 'text', 'expression', false],
      ['region', 'text', 'none', false],
      ['code', 'integer', 'none', false],
      ['total', null, 'none', false],
      ['User type', null, 'none', false],
      ['stamp', null, 'none', false],
      ['rank', 'integer', 'none', true],
      ['doubled', 'integer', 'expression', true],
      ['domains', null, 'none', false],
      ['modified', null, 'none', false],
    ]);
    expect(items!.columns[1]).toMatchObject({ required: true, type: 'integer' });
    expect(items!.columns[8]).toMatchObject({ required: false, type: 'numeric(8,2)' });
  });

  it('preserves key order, relationships, user triggers, policies and index flags', async () => {
    const tables = await inspect();
    expect(tables[3]?.primary).toEqual(['code', 'region']);
    expect(tables[0]).toMatchObject({
      primary: ['id'],
      policies: ['scoped'],
      triggers: ['audit_changes'],
      rowSecurity: true,
    });
    expect(tables[0]?.constraints).toEqual(
      expect.arrayContaining([
        {
          name: 'buyer',
          kind: 'foreign',
          columns: ['code', 'region'],
          references: { schema: legacy, table: 'customers', columns: ['code', 'region'] },
        },
        { name: 'note_check', kind: 'check', columns: ['note'] },
      ]),
    );
    expect(tables[0]?.indexes).toEqual(
      expect.arrayContaining([
        {
          name: 'active_code',
          unique: true,
          columns: ['code', 'region'],
          partial: true,
          expression: false,
        },
        { name: 'folded_note', unique: false, columns: [], partial: false, expression: true },
      ]),
    );
    expect(tables[3]?.triggers).toEqual([]);
  });

  it('limits verification to exact granted pairs and hides unselected relationship labels', async () => {
    const pair = { schema: 'limited', table: 'visible' };
    const source = { schema: legacy, table: 'Line items' };
    const selected = await inspect([legacy, 'limited'], [pair, source]);
    expect(selected.map((t) => t.name)).toEqual(['Line items', 'visible']);
    expect(selected[0]?.fingerprint).toEqual((await inspect())[0]?.fingerprint);
    expect(selected[0]?.constraints).toContainEqual({
      name: 'buyer',
      kind: 'foreign',
      columns: ['code', 'region'],
    });
    expect(selected[1]?.constraints).toContainEqual({
      name: 'outside',
      kind: 'foreign',
      columns: ['parent'],
    });
    expect(JSON.stringify(selected)).not.toMatch(/private_|denied|customers/);
    for (const table of ['partial', 'absent', 'VISIBLE', "' OR true --"]) {
      await expect(inspect(['limited'], [pair, { schema: 'limited', table }])).rejects.toThrow(
        /read-only access/,
      );
    }
    await expect(inspect(['limited'], [])).rejects.toThrow(/read-only access/);
  });

  it('rejects partial and inaccessible selections, absent schemas and writable sessions', async () => {
    expect(await inspect(['empty'])).toEqual([]);
    for (const name of ['missing', 'denied', 'limited', legacy.toUpperCase(), "x' OR true --"])
      await expect(inspect([legacy, name])).rejects.toThrow(/read-only access/);
    await expect(readPostgresCatalog(db, [legacy])).rejects.toThrow(/read-only access/);
  });

  it('recognizes ordinary inheritance and foreign tables without calling a foreign server', async () => {
    await db.script(`
      CREATE SCHEMA specials;
      CREATE TABLE specials.parent (id uuid PRIMARY KEY);
      CREATE TABLE specials.child () INHERITS (specials.parent);
      CREATE FOREIGN DATA WRAPPER unavailable NO HANDLER;
      CREATE SERVER private_server FOREIGN DATA WRAPPER unavailable;
      CREATE FOREIGN TABLE specials.remote (id uuid) SERVER private_server OPTIONS (path 'private_path');
      GRANT USAGE ON SCHEMA specials TO private_reader;
      GRANT SELECT ON ALL TABLES IN SCHEMA specials TO private_reader;
    `);
    const tables = await inspect(['specials']);
    expect(tables).toMatchObject([
      { name: 'child', kind: 'table', inherits: true },
      { name: 'parent', kind: 'table', inherits: true },
      { name: 'remote', kind: 'foreign', inherits: false },
    ]);
    expect(JSON.stringify(tables)).not.toContain('private_');
  });

  it('fingerprints changes to hidden definitions without depending on table contents', async () => {
    await db.script(`
      CREATE SCHEMA versions;
      CREATE TABLE versions.test (x integer DEFAULT 4, CONSTRAINT valid CHECK(x > 0));
      CREATE INDEX numbers ON versions.test (x) WHERE x > 1;
      CREATE VIEW versions.v AS SELECT 3 AS x;
      GRANT USAGE ON SCHEMA versions TO private_reader;
      GRANT SELECT ON ALL TABLES IN SCHEMA versions TO private_reader;
    `);
    const original = await inspect(['versions']);
    await db.query('INSERT INTO versions.test DEFAULT VALUES');
    expect(await inspect(['versions'])).toEqual(original);
    let previous = original;
    for (const change of [
      'ALTER TABLE versions.test ALTER COLUMN x SET DEFAULT 5',
      'ALTER TABLE versions.test DROP CONSTRAINT valid, ADD CONSTRAINT valid CHECK(x > 2)',
      'DROP INDEX versions.numbers; CREATE INDEX numbers ON versions.test (x) WHERE x > 2',
    ]) {
      await db.script(change);
      const current = await inspect(['versions']);
      expect(current[0]?.fingerprint).not.toBe(previous[0]?.fingerprint);
      expect(current[0]).toEqual({ ...previous[0], fingerprint: current[0]?.fingerprint });
      expect(current[1]).toEqual(original[1]);
      previous = current;
    }
    await db.query('CREATE OR REPLACE VIEW versions.v AS SELECT 9 AS x');
    const updated = await inspect(['versions']);
    expect(updated[0]).toEqual(previous[0]);
    expect(updated[1]?.fingerprint).not.toBe(original[1]?.fingerprint);
  });
});
