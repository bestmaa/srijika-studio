# Choose a database

PGlite runs embedded PostgreSQL in the API process and persists data in a project directory. Start here if you have Node.js and no database server. Choose PostgreSQL if your team already shares a database or your deployment needs multiple server processes. Both choices use the same resource declarations and versioned SQL migrations.

## Start directly on PostgreSQL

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

Set `DATABASE_URL` for the API process as well. Give the starter distinct `ORDERS_READ_TOKEN` and `ORDERS_EDIT_TOKEN` values, then start it with `npx @srijika/cli backend serve shop/apps/api --port 3000`. From another terminal with the same read token, check `curl -fsS -H "Authorization: Bearer $ORDERS_READ_TOKEN" 'http://127.0.0.1:3000/api/orders?limit=1'`.

## Use separate PostgreSQL roles

Use this variant in place of the single-role URL settings **before** applying migrations or running a local transfer. The API connects with `DATABASE_URL`. The CLI uses `MIGRATION_DATABASE_URL` for migration inspect, apply and the destination side of a transfer. Both URLs must reach the same database. In this example, `shop_migrator` owns the database and `shop_app` is an existing login with `CONNECT` on it.

```sh
export DATABASE_URL='postgresql://shop_app:PASSWORD@HOST:5432/shop'
export MIGRATION_DATABASE_URL='postgresql://shop_migrator:PASSWORD@HOST:5432/shop'
```

After `migrate apply` or a successful `promote`, connect as the migration owner with `psql "$MIGRATION_DATABASE_URL"` and grant the starter's declared operations access to its Orders table:

```sql
GRANT USAGE ON SCHEMA srijika_data TO shop_app;
GRANT SELECT, INSERT, UPDATE ON TABLE srijika_data.orders TO shop_app;
```

When you enable delete, add the corresponding `DELETE` privilege. Grant access to new tables as you introduce them. Keep migration credentials in the migration job. The running API uses its application login.

## Start locally with PGlite

```sh
npx @srijika/cli backend workspace create shop --database pglite
npx @srijika/cli backend migrate plan shop/apps/api
npx @srijika/cli backend migrate apply shop/apps/api
npx @srijika/cli backend migrate inspect shop/apps/api
```

Local storage lives under `shop/apps/api/.srijika/local-db/data`. The enclosing directory has its own Git ignore file. One process owns a local database at a time. Stop the development server before running a separate migration or transfer command. Following an unclean shutdown, inspect the PID in `.srijika/local-db/owner.lock`. After verifying the owning process has exited, remove the stale lock and reopen the project.

For an existing empty API directory, use `npx @srijika/cli backend init apps/api --database postgres` or `--database pglite`, then add the [Orders declaration](BACKEND_COMPILER.md). Setup creates `src/features` and `srijika.database.json`. Omitting the flag prompts in an interactive terminal and defaults to PGlite in a noninteractive invocation. An existing API without a selection file keeps the original PostgreSQL migration behavior.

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

The transfer loads a logical SQL dump into memory. For a large database, provision memory for the dump and test the transfer on the intended PostgreSQL version. Project-owned extensions and objects outside the two managed schemas require separate deployment. See the [PGlite filesystem](https://pglite.dev/docs/filesystems) and [SQL dump](https://pglite.dev/docs/pglite-tools) references.
