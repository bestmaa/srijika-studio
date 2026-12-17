# Choose a database

PGlite runs embedded PostgreSQL in the API process and persists data in a project directory. Start here if you have Node.js and no database server. Choose PostgreSQL if your team already shares a database or your deployment needs multiple server processes. SQLite is also available when development requires a persistent SQLite file. The three drivers use the same resource declarations.

For Rust or Go, follow [native SQLite setup and reviewed PostgreSQL transfer](BACKEND_NATIVE_SQLITE.md). The native targets default to PostgreSQL. PGlite is available with TypeScript.

The TypeScript examples below create an API-only workspace with sample token bindings. To add browser-based sign-in, append `--apps admin` to the **workspace create** command. Review the extra account, role and activity tables in the migration. After applying it, use [first-owner setup](BACKEND_ADMIN.md) instead of the sample token instructions.

## Start locally with SQLite

Use the supported Node.js 22.23.4 or newer runtime. From the directory that will contain the new project, run these commands:

```sh
npx @srijika/cli backend workspace create shop --database sqlite
npx @srijika/cli backend check shop/apps/api
npx @srijika/cli backend migrate plan shop/apps/api
```

Review `sqlite.sql` for the local database and its companion `up.sql` for PostgreSQL in `shop/apps/api/migrations/srijika/000001/`. Commit both scripts and `schema.json` together. The SQLite history checks the pair so the PostgreSQL recipe stays tied to the local data it will receive.

```sh
npx @srijika/cli backend migrate apply shop/apps/api
npx @srijika/cli backend migrate inspect shop/apps/api
```

The CLI writes `shop/apps/api/.srijika/local-db/data.sqlite` and ignores the local database directory in Git. Set the starter API tokens as below and use the same `backend serve` command. Stop the API before migrating or copying the local file for backup. Keep the numbered migrations and database file together when restoring.

Resource types map to SQLite STRICT tables. The service converts booleans and timestamps at the API boundary. Custom actions that use raw SQL receive `db.dialect === 'sqlite'` on this driver and access a resource such as Orders at `srijika_data_orders`. Keep raw SQL portable or provide SQL for both drivers. A schema change can rebuild a SQLite table. Generated replacements stop when the table has custom columns, indexes or triggers. Use an explicit migration that preserves those objects. Review both plans and add any required backfill before applying them.

## Start directly on PostgreSQL

With CLI 0.12.0, see [shared PostgreSQL migrations](BACKEND_POSTGRES.md) before deploying an existing project or changing targets. The 0.11.0 baseline supports the new database commands below. Use [0.12.0](BACKEND_PATHS.md#install-the-candidate) for `migrate verify`, `--target` and `--review`.

Create a database in your hosting dashboard and copy its PostgreSQL connection URL, including any TLS options. For a self-managed server, a role with `CREATEDB` can run `createdb -h localhost -U shop_owner -W shop`. The database and login must already exist when the CLI connects.

The Bash commands below use one database-owner login for setup and runtime. Replace the URL with your own. Keep it in the shell or deployment environment and out of Git. Run these commands from the directory that will contain the new `shop` workspace.

```sh
export DATABASE_URL='postgresql://shop_owner:PASSWORD@HOST:5432/shop'
unset MIGRATION_DATABASE_URL
npx @srijika/cli backend workspace create shop --database postgres
npx @srijika/cli backend check shop/apps/api
npx @srijika/cli backend migrate plan shop/apps/api
```

Review the generated SQL and snapshot in `shop/apps/api/migrations/srijika/000001/`. Apply the migration and confirm that `applied` contains `000001` and `pending` is empty:

```sh
npx @srijika/cli backend migrate apply shop/apps/api
npx @srijika/cli backend migrate inspect shop/apps/api
```

Set `DATABASE_URL` for the API process as well. Give the API-only starter distinct `ORDERS_READ_TOKEN` and `ORDERS_EDIT_TOKEN` values, then start it with `npx @srijika/cli backend serve shop/apps/api --port 3000`. From another terminal with the same read token, check `curl -fsS -H "Authorization: Bearer $ORDERS_READ_TOKEN" 'http://127.0.0.1:3000/api/orders?limit=1'`.

## Use separate PostgreSQL roles

Use this variant in place of the single-role URL settings **before** applying migrations or running a local transfer. The API connects with `DATABASE_URL`. The CLI uses `MIGRATION_DATABASE_URL` for migration inspect, apply and the destination side of a transfer. Both URLs must reach the same database. In this example, `shop_migrator` owns the database and `shop_app` is an existing login with `CONNECT` on it.

```sh
export DATABASE_URL='postgresql://shop_app:PASSWORD@HOST:5432/shop'
export MIGRATION_DATABASE_URL='postgresql://shop_migrator:PASSWORD@HOST:5432/shop'
```

After `migrate apply` or a successful `promote`, connect as the migration owner with `psql "$MIGRATION_DATABASE_URL"` and grant the starter's declared operations access to its Orders table:

```sql
GRANT USAGE ON SCHEMA srijika_data, srijika_meta TO shop_app;
GRANT SELECT ON TABLE srijika_meta.migrations TO shop_app;
GRANT SELECT, INSERT, UPDATE ON TABLE srijika_data.orders TO shop_app;
```

For the built-in admin, grant the runtime role access to the additional tables in your reviewed migration. The role needs to read the account and permission assignments, write sessions and grant changes, and record activity.

```sql
GRANT SELECT, INSERT, UPDATE ON TABLE
  srijika_data.accounts, srijika_data.departments, srijika_data.roles TO shop_app;
GRANT SELECT, INSERT, DELETE ON TABLE
  srijika_data.sessions, srijika_data.memberships, srijika_data.permissions,
  srijika_data.activity TO shop_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE srijika_data.recoverykeys TO shop_app;
```

When you enable delete, add the corresponding `DELETE` privilege. Grant access to new tables as you introduce them. Keep migration credentials in the migration job. The running API uses its application login. Give it read access to the history table without permission to change migration records or create schema objects.

After applying grants, run the [read-only verification](BACKEND_POSTGRES.md#verify-before-serving) with the application login before serving. An empty local plan only describes the files. Check the server for pending versions using `backend migrate inspect` in the migration job.

## Start locally with PGlite

```sh
npx @srijika/cli backend workspace create shop --database pglite
npx @srijika/cli backend migrate plan shop/apps/api
npx @srijika/cli backend migrate apply shop/apps/api
npx @srijika/cli backend migrate inspect shop/apps/api
```

Local storage lives under `shop/apps/api/.srijika/local-db/data`. The enclosing directory has its own Git ignore file. One process owns a local database at a time. Stop the development server before running a separate migration or transfer command. Following an unclean shutdown, inspect the PID in `.srijika/local-db/owner.lock`. After verifying the owning process has exited, remove the stale lock and reopen the project.

For an existing empty API directory, use `npx @srijika/cli backend init apps/api --database postgres` or the local choices `--database sqlite` and `--database pglite`, then add the [Orders declaration](BACKEND_COMPILER.md). Setup creates `src/features` and `srijika.database.json`. Omitting the flag prompts in an interactive terminal and defaults to PGlite in a noninteractive invocation. An existing API without a selection file keeps the original PostgreSQL migration behavior.

## Move a populated SQLite project to PostgreSQL

These commands use the TypeScript target. For Go or Rust, [preview the transfer with the matching target](BACKEND_NATIVE_SQLITE.md#review-and-transfer) and apply the reviewed ID.

1. Stop the API and any other local writers. Back up `.srijika/local-db/data.sqlite` and keep the original `sqlite` selection. Run `backend migrate plan`, review the paired scripts, then run `backend migrate apply` and `backend migrate inspect` against the original API directory. Confirm `pending` is empty.
2. Provision a PostgreSQL database with neither managed schema, `srijika_data` and `srijika_meta`. The transfer uses `up.sql` to create the PostgreSQL schema and migration history. Set both URLs as above when you use separate roles.

```sh
export DATABASE_URL='postgresql://shop_owner:PASSWORD@HOST:5432/shop'
unset MIGRATION_DATABASE_URL
npx @srijika/cli backend promote shop/apps/api
npx @srijika/cli backend migrate inspect shop/apps/api
```

3. Compare the reported row counts and migration count. The transfer copies existing UUIDs and validates foreign keys when PostgreSQL accepts the records. The CLI changes the project selection to `postgres` after committing the transfer. The local copy remains available. Verify no migrations are pending, set the runtime URL on the API, restart it and read a known record by its original ID.

PostgreSQL builds the managed schemas from the companion migration scripts. The copied SQLite rows replace any data that those scripts insert into managed tables. Review handwritten PostgreSQL migrations so they can run on a clean destination. Apply PostgreSQL user triggers in a later migration so record copying cannot run their effects twice. The transfer copies the managed resource tables. Provision project-owned objects separately. Stop writers through verification and keep the SQLite file as a cutover backup. Use the recovery steps below if the PostgreSQL commit succeeds and the local configuration update is interrupted.

## Move a populated PGlite project to PostgreSQL

1. Stop the API and all local writers. Keep the original project and its `pglite` selection. From the parent of `shop`, run:

```sh
npx @srijika/cli backend migrate plan shop/apps/api
# Review any newly generated SQL before applying it.
npx @srijika/cli backend migrate apply shop/apps/api
npx @srijika/cli backend migrate inspect shop/apps/api
```

2. After confirming `pending` is empty, provision a destination without either `srijika_data` or `srijika_meta`. Let `promote` create both on the server. Use the following single-role settings, or the two URLs under **Use separate PostgreSQL roles** above.

```sh
export DATABASE_URL='postgresql://shop_owner:PASSWORD@HOST:5432/shop'
unset MIGRATION_DATABASE_URL
npx @srijika/cli backend promote shop/apps/api
```

3. Inspect the result. With one order and one migration it is `{"driver":"postgres","rows":{"orders":"1"},"migrations":1}`. The transfer restores the two schemas and checks table counts and migration history in one transaction. After PostgreSQL commits, the CLI updates the driver in `shop/apps/api/srijika.database.json`. Verify the file and check the server history:

```sh
cat shop/apps/api/srijika.database.json
npx @srijika/cli backend migrate inspect shop/apps/api
```

4. Expect the same applied versions and an empty pending list. Grant the runtime permissions above if using separate roles. Deploy the updated selection and runtime URL together, restart the API and read a known record by its original ID. The original local directory is retained.

An occupied target is rejected before restore. A failed SQL restore rolls back its transaction and leaves the local selection in place. If PostgreSQL committed but the configuration write failed, verify the destination and set the driver to `postgres` in the selection file. An interrupted connection around commit can leave the result uncertain. Inspect the destination before retrying. Once new writes land on the server, the retained local copy represents the earlier cutover point.

Built-in accounts are stored in the same database. Include their tables in your backup and access checks. A transferred installation with existing accounts must still show the sign-in form. If it asks you to create an owner, stop and verify the selected database and restored rows before entering any credentials.

The PGlite transfer loads a logical SQL dump into memory. For a large database, provision memory for the dump and test the transfer on the intended PostgreSQL version. Project-owned extensions and objects outside the two managed schemas require separate deployment. See the [PGlite filesystem](https://pglite.dev/docs/filesystems) and [SQL dump](https://pglite.dev/docs/pglite-tools) references.
