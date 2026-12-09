# PostgreSQL migrations

For local PGlite, the initial driver selection and transfer to PostgreSQL, see [database setup](BACKEND_DATABASE_SETUP.md).

Build the repository CLI with `pnpm cli:build`. Point it at the API app containing the [resource declarations](BACKEND_COMPILER.md). Planning uses files and works offline.

```sh
pnpm srijika backend migrate plan apps/api --dry-run
pnpm srijika backend migrate plan apps/api
pnpm srijika backend migrate inspect apps/api
pnpm srijika backend migrate apply apps/api
```

The second command writes the next numbered directory under `apps/api/migrations/srijika`. Review and commit both `up.sql` and `schema.json`. The SQL is the deployment script. The snapshot is the compiler's baseline for the next schema change. Operations and client-only field flags do not change the database schema.

Set `DATABASE_URL` to the connection URI for an existing PostgreSQL database. For separate privileges set `MIGRATION_DATABASE_URL` to a migration role with permission to create the data and history schemas. Supply connection settings through the environment. Inspection lists applied and pending versions and makes no schema changes. Apply creates `srijika_data` and `srijika_meta`, serializes migration runners using a transaction-scoped lock and records each version and checksum. Grant the application's runtime role the required privileges on data tables separately.

For a field rename, run `pnpm srijika backend migrate plan apps/api --rename orders.note=message`. Check the SQL for a column rename. A drop and add discards the old values. Planning reports drops, type conversions and new required columns. Add data backfills to the pending SQL before tightening a constraint. Pending SQL runs inside the runner's transaction. Keep transaction control in the runner. Once applied, preserve the SQL and snapshot byte-for-byte. A failed batch rolls back its changes and history together. Fix the pending migration, inspect and retry.

Run the integration test with `SRIJIKA_TEST_POSTGRES_BIN` set to the directory containing `initdb` and `pg_ctl`. It creates a temporary PostgreSQL cluster on a private Unix socket under the test user's account and removes it afterwards.
