# Choose a database

PGlite runs embedded PostgreSQL in the API process and persists data in a project directory. Start here if you have Node.js and no database server. Choose PostgreSQL if your team already shares a database or your deployment needs multiple server processes. Both choices use the same resource declarations and versioned SQL migrations.

From this repository build the CLI with `pnpm cli:build`. Create an empty API directory and run one setup command.

| Choice            | Setup                                                    |
| ----------------- | -------------------------------------------------------- |
| Local development | `pnpm srijika backend init apps/api --database pglite`   |
| PostgreSQL server | `pnpm srijika backend init apps/api --database postgres` |

The directory must exist. In a terminal, omitting the flag prompts for a choice. A noninteractive invocation defaults to persistent local PGlite. Setup creates `src/features` and `srijika.database.json`. Commit the selection with the project. PostgreSQL connection URLs belong in the deployment environment. For an existing API without a selection file, the migration commands keep their original PostgreSQL behavior.

Add the [Orders declaration](BACKEND_COMPILER.md), then run:

```sh
pnpm srijika backend migrate plan apps/api
pnpm srijika backend migrate apply apps/api
pnpm srijika backend migrate inspect apps/api
```

Local storage lives under `apps/api/.srijika/local-db/data`. The enclosing directory has its own Git ignore file. One process owns a local database at a time. Stop the development server before running a separate migration or transfer command. Following an unclean shutdown, inspect the PID in `.srijika/local-db/owner.lock`. After verifying the owning process has exited, remove the stale lock and reopen the project.

## Move local records to a server

1. Stop local writers. Apply outstanding migrations locally, then check that inspect reports an empty pending list.
2. Provision a PostgreSQL database and set `DATABASE_URL` for the application. Optionally set `MIGRATION_DATABASE_URL` for a migration role in the **same database**. When the URLs differ, the CLI verifies that both connections reach the same database before restoring data. The destination must have neither of the two managed schemas. Grant the runtime role its required privileges following restore when using separate roles.
3. Run `pnpm srijika backend promote apps/api`. The CLI uses PGlite's SQL dump of `srijika_data` and `srijika_meta`, preserving records, constraints and migration history. The restore, row-count checks and history comparison run in one PostgreSQL transaction. For recovery and testing the original local directory is retained.
4. A successful transfer changes the driver in `srijika.database.json` to `postgres`. Review the reported table counts, restart the API with the runtime connection URL and run `backend migrate inspect`. Coordinate deployment of the updated driver selection to other processes.

An occupied target is rejected before restore. A failed SQL restore rolls back its transaction and leaves the local selection in place. If PostgreSQL committed but the configuration write failed, verify the destination and set the driver to `postgres` in the selection file. An interrupted connection around commit can leave the result uncertain. Inspect the destination before retrying. Once new writes land on the server, the retained local copy represents the earlier cutover point.

The transfer loads a logical SQL dump into memory. For a large database, provision memory for the dump and test the transfer on the intended PostgreSQL version. Project-owned extensions and objects outside the two managed schemas require separate deployment. See the [PGlite filesystem](https://pglite.dev/docs/filesystems) and [SQL dump](https://pglite.dev/docs/pglite-tools) references.
