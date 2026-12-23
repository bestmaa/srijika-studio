# Discover existing PostgreSQL tables

Use `srijika backend discover` to review an existing database before connecting an adapter. The command reads the PostgreSQL catalog through `DATABASE_URL` in a read-only transaction. It never queries application rows, writes to the database or exports credentials, raw default expressions or DDL. Keep the report private because it includes database object names.

Adoption saves a reviewed mapping in the API project. The original application still owns its tables and migrations. The mapping reserves resource names for your adapter. It creates no routes, grants, SQL files or applied migration entries. Keep [Srijika-managed migrations](BACKEND_POSTGRES.md) separate.

## Prepare a rehearsal

Before using a real database, back up the schema, data, grants and current application revision. Restore the backup to an isolated staging database. Record schema and data checksums there using the database owner's tools. Confirm that existing clients still work and compare the checksums after the rehearsal.

For a **disposable demo only**, run this setup SQL in an empty test database as an administrator who can create roles. The demo includes a populated table, a composite key and a view.

```sql
CREATE SCHEMA legacy;
CREATE TABLE legacy."Sales Orders" (
  "Order ID" uuid PRIMARY KEY,
  "Note" text,
  "Private memo" text DEFAULT 'sample memo'
);
INSERT INTO legacy."Sales Orders" ("Order ID", "Note")
VALUES ('00000000-0000-4000-8000-000000000001', 'Training order');
CREATE TABLE legacy.lines (
  order_id uuid REFERENCES legacy."Sales Orders" ("Order ID"),
  line_no bigint,
  details jsonb,
  attachment bytea,
  tags text[],
  PRIMARY KEY (order_id, line_no)
);
INSERT INTO legacy.lines (order_id, line_no, details, tags)
VALUES ('00000000-0000-4000-8000-000000000001', 9007199254740993, '{"units":2}', ARRAY['sample', NULL]);
CREATE VIEW legacy.notes AS SELECT "Note" FROM legacy."Sales Orders";

CREATE ROLE catalog_reader LOGIN;
ALTER ROLE catalog_reader SET default_transaction_read_only = on;
GRANT USAGE ON SCHEMA legacy TO catalog_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA legacy TO catalog_reader;
```

Configure login through your database provider and set `DATABASE_URL` privately for the dedicated read-only account. For full discovery it needs database access, schema `USAGE` and `SELECT` on every column of every relation in the selected schemas. Use a restricted staging copy if those grants would expose sensitive data. Keep the migration account out of this process. Give the deployed adapter its own role with only the privileges its queries need.

## Inspect the catalog

Use the source build below for extended types and composite keys. [CLI 0.14.0](BACKEND_PATHS.md#install-from-npm) supports the single UUID example only. The example below starts at the root of a [source checkout](DEVELOPMENT.md). For an existing PostgreSQL API, set `api` to its directory and skip the temporary directory and initialization commands.

```sh
pnpm cli:build
cli=packages/cli/dist/cli.mjs
unset MIGRATION_DATABASE_URL
api="$(mktemp -d)"
node "$cli" backend init "$api" --database postgres
node "$cli" backend discover "$api" --schemas legacy --json
```

Select 1 to 32 distinct schemas, for example `--schemas legacy,public`. The names `pg_*`, `information_schema`, `srijika_data` and `srijika_meta` are reserved. Narrow the selection if it exceeds 512 relations or 10,000 metadata entries.

Inspect each entry in `tables` for keys, columns, constraints, indexes, relationships and `issues`. The memo default should appear as `expression`, with its value hidden. Check that `lines.primary` lists `order_id` before `line_no` and that the view `notes` has an issue.

- Choose independent ordinary tables with a primary key. Each key column must be a `uuid`, `integer`, `bigint`, `text` or `boolean`. Leave views, inherited or partitioned tables, custom triggers, row security and policy handling with the existing application.
- External mappings accept `uuid`, `text`, `integer`, `boolean`, `timestamptz`, `jsonb`, `bigint`, `bytea` and arrays of these built-ins without type modifiers. The report calls `timestamptz` and its array `timestamp` and `timestamp[]`. Omit generated and identity columns. If one is part of the key, leave the table with its original owner. Keep any table whose behavior depends on omitted columns under separate review.
- Resolve name collisions explicitly. Each table has one resource owner and each column maps to at most one field. Choose a unique resource name that no managed resource uses.

## Map only the fields you need

Save this as `mapping.json` inside the API directory. Use exact database names, including spaces and case. The keys under `fields` are API field names. For resource and field names, start with a lowercase ASCII letter and use only lowercase letters, digits and underscores, up to 63 characters. Map a single primary key to `id`.

All mapped fields start private, including `id`. This example selects only `note` for exposure and leaves the memo, lines and view unmapped.

```json
{
  "version": 1,
  "resources": [
    {
      "schema": "legacy",
      "table": "Sales Orders",
      "resource": "orders",
      "fields": { "id": "Order ID", "note": "Note" },
      "expose": ["note"]
    }
  ]
}
```

```sh
node "$cli" backend discover "$api" --schemas legacy --map mapping.json --json
```

Review `resources` alongside the catalog. Check each field's column, type, required status, primary key and privacy. Here `id` must have `private: true` and `note` must have `private: false`. Omit `expose` to keep both private. Your adapter must enforce authorization and field projection when serving requests.

### Include a composite key

To include the second table, append this object to the same `resources` array **before** adoption and rerun the preview. Every key component needs its own field. Choose names that fit the existing API. Do not concatenate the parts into a synthetic ID.

```json
{
  "schema": "legacy",
  "table": "lines",
  "resource": "lines",
  "fields": {
    "line": "line_no",
    "order": "order_id",
    "details": "details",
    "attachment": "attachment",
    "tags": "tags"
  },
  "expose": ["tags"]
}
```

In `resources`, expect `primaryKey: ["order", "line"]` in database key order, even when the fields appear in another order. Both key fields have `primary: true` and stay private. Leaving out a key component, mapping a column twice or exposing an unmapped field fails the preview. Changing the key order invalidates the review. Existing single-key baselines keep their original shape and fingerprints, including tables with previously unsupported columns left unmapped.

Use the [Go example](BACKEND_GO_POSTGRES.md#read-an-external-table) to bind both key values. These types apply to externally owned mappings. Managed declarations, migrations and generated CRUD retain their original types and single UUID identity. The Python `mapped_read` helper expects a single UUID and its original scalar projection. Use a custom adapter for extended mappings.

## Adopt and verify

Repeat the preview against the intended database before adoption. Restoring a backup can change internal catalog identifiers and therefore the table fingerprints. Replace `REVIEW_ID` below with the exact `reviewId` from the reviewed preview for that database.

```sh
node "$cli" backend discover "$api" --schemas legacy --map mapping.json --adopt REVIEW_ID --json
node "$cli" backend discover "$api" --verify --json
```

Look for `adopted: true` and then `verified: true`. Adoption creates `migrations/srijika.baseline.json` once. Review the file alongside the mapping and keep both with the corresponding API revision. Verification reads the saved baseline and rechecks the mapped tables, including their omitted columns. It does not reread `mapping.json`. Verification checks access only to mapped tables, so an unrelated new table needs no additional grants. Run it before routing traffic to an adapter.

**Drift or stale review.** Pause deployment, inspect the live catalog and review the mapping again. If the external owner changed a table, agree on compatibility and repeat the staging rehearsal. Prepare a replacement in a separate checkout with the prior baseline preserved for comparison. Adoption refuses to overwrite an existing baseline. Never edit a fingerprint to bypass verification.

**Rollback.** Route traffic back to the prior service and restore its project revision, including its original baseline if present. For a first adoption with no adapter deployed, reverting the mapping and baseline is sufficient. Discovery requires no database rollback. Coordinate any independent schema or data recovery with the external owner.
