# Share PostgreSQL migrations across backend targets

Keep **one migration history per API**. All [binding targets](BACKEND_BINDINGS.md#plan-a-different-target) use the same database schema derived from the [backend IR](BACKEND_IR.md). Changing only the HTTP host, handler language or policy implementation requires no database migration. Retain the original numbered files and point the new deployment at the same database.

Use [CLI 0.12.0](BACKEND_PATHS.md#install-the-candidate) for target selection, destructive-change review and `migrate verify`. The examples below build it from source. For initial database selection, SQLite, PGlite and local transfers, see [database setup](BACKEND_DATABASE_SETUP.md).

For tables managed by another application, start with [read-only discovery and reviewed mapping](BACKEND_DISCOVERY.md). Their history stays with the original owner.

For connection pooling and custom SQL actions, see [Go PostgreSQL storage](BACKEND_GO_POSTGRES.md), [Rust PostgreSQL storage](BACKEND_RUST_POSTGRES.md) or [Python PostgreSQL storage](BACKEND_PYTHON_POSTGRES.md).

## Check a target switch

Start at the repository root with [dependencies installed](DEVELOPMENT.md). Set `api` to the API directory containing `src/features` and its migration history. These examples use an existing PostgreSQL project with TypeScript and Rust bindings. Choose a configured target from `typescript` (the default), `rust`, `go` or `python`.

```sh
pnpm cli:build
cli=packages/cli/dist/cli.mjs
api=shop/apps/api
node "$cli" backend migrate plan "$api" --target typescript --dry-run
node "$cli" backend migrate plan "$api" --target rust --dry-run
```

Planning is offline. It compares database fields and constraints to the latest local `schema.json`. For a binding-only switch on a current project, both plans should show `id: null`, empty SQL and no warnings. If either proposes SQL, stop and review the schema change separately. The target option selects a binding map for validation. It does not install a native runtime.

**An empty plan can coexist with an unapplied migration.** Check server history separately in the [migration job](#separate-credentials) with `MIGRATION_DATABASE_URL` set.

```sh
node "$cli" backend migrate inspect "$api"
```

Inspection lists `applied` and `pending` versions, compares recorded checksums with the files and checks the live schema against the last applied snapshot. If `pending` is empty, proceed to [runtime verification](#verify-before-serving). Skip apply during a clean target switch. Existing rows, constraints, indexes and history stay in place.

## Separate credentials

| Process           | Connection and access                                                                                                                                                                                                          |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Plan              | Reads project files offline.                                                                                                                                                                                                   |
| Inspect and apply | Give the migration job `MIGRATION_DATABASE_URL`. The migration owner manages `srijika_data` and `srijika_meta`. For a local single-login setup these commands fall back to `DATABASE_URL`.                                     |
| Verify and serve  | Supply only `DATABASE_URL` for the restricted application login. It needs schema usage, read access to `srijika_meta.migrations` and the managed tables, and only the writes its operations use. No DDL privileges are needed. |

Use a secret store and ensure both URLs reach the same database. Apply the [runtime grants](BACKEND_DATABASE_SETUP.md#use-separate-postgresql-roles) after the first migration and whenever new tables appear. Keep migration credentials out of application processes.

## Plan a schema change

Change the resource declaration and review the dry run first. For a rename, update the field in the declaration and supply the mapping during **both** preview and file creation. For other changes omit `--rename`.

```sh
node "$cli" backend migrate plan "$api" --target typescript --dry-run --rename orders.note=message
node "$cli" backend migrate plan "$api" --target typescript --rename orders.note=message
```

Check for `RENAME COLUMN` to preserve existing values. A drop followed by an add loses the old values. Plan with one target and share the resulting files. Review and commit `up.sql` and `schema.json` together under `migrations/srijika/000001/` or the next consecutive directory.

When writing a plan, the planner records its process ID in `.srijika-migration-plan.lock` at the API root. Wait for an active writer to finish. After a crash, check the process ID on the machine that ran the planner and inspect any new migration directory. Clear a stale lock only after confirming no planner is running. Rerun the dry run before creating more files.

SQL runs inside the migration runner's transaction. Leave transaction control to the runner. Add any required backfill before `SET NOT NULL` in **unapplied** SQL. Keep applied files byte-for-byte unchanged.

## Review and deploy a pending batch

1. Back up the database, including both managed schemas, application-owned objects and grants. Retain the matching API revision and migration files. Restore the backup to an isolated database and rehearse the deployment there. Record row counts and representative IDs for comparison.
2. Check compatibility with running clients. For a breaking change, coordinate a maintenance window or deploy an additive change first, backfill and switch readers before removing old fields. Pause conflicting writers during cutover.
3. Run `migrate inspect` against the intended database. Read every pending SQL file and its snapshot. If a migration is outstanding, deploy the reviewed batch in order or hold the new service until it can be applied.
4. Run the migration job once. The runner takes a transaction-scoped lock, records the version and checksum with each change, and checks the resulting managed schema before committing. Reinspect and require an empty `pending` list.

If inspection returns a `reviewId`, pass that exact value in place of `REVIEW_ID` after review. Dropped tables or columns, type changes, removed constraints and handwritten SQL such as backfills require review. An explicit generated column rename preserves its data. If the pending files change, inspect and review again.

```sh
node "$cli" backend migrate apply "$api" --review REVIEW_ID
node "$cli" backend migrate inspect "$api"
```

When inspection reports no review ID, use `node "$cli" backend migrate apply "$api"` for the reviewed pending batch. An alternative setup workflow uses `backend setup --apply <planId>` after reviewing the complete setup preview, including pending SQL. The setup plan ID belongs to that separate command.

## Verify before serving

Use the same release files and restricted `DATABASE_URL` as the application. Check the candidate target, then check the previous target while rehearsing a switch back.

```sh
unset MIGRATION_DATABASE_URL
node "$cli" backend migrate verify "$api" --target rust
node "$cli" backend migrate verify "$api" --target typescript
```

Verification is read-only. Expect `verified: true` and the same `applied` versions for both targets. It checks history, checksums, runtime read access, columns, types, nullability, UUID primary keys and defaults, and expected unique and foreign-key constraints and their supporting indexes. Check custom indexes and project-owned objects separately. Managed TypeScript startup, including [custom HTTP adapters](BACKEND_ADAPTERS.md), verifies PostgreSQL before serving. Startup never applies migrations.

After verification, read known records through the application and check permissions. Compare row counts, saved IDs and migration history against the rehearsal baseline before switching traffic. Use the [Orders compatibility suite](BACKEND_ORDERS_COMPATIBILITY.md) only on its own empty disposable service.

## Recover or roll back

| Finding                               | Action                                                                                                                                                                                                                                 |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A migration plan is missing           | Generate and review the missing files from the intended release.                                                                                                                                                                       |
| Pending versions or a stale review ID | Reinspect the intended database and review the outstanding batch. Keep the new service out of traffic until verification succeeds.                                                                                                     |
| History conflict                      | Check the database identity and deployment revision. Restore the exact applied files from version control. Never rewrite history rows or checksums to force a match.                                                                   |
| Schema drift or permission error      | Reconcile the actual schema or grants with the reviewed snapshot. Test any repair on a copy, then verify again.                                                                                                                        |
| Failed SQL                            | The failed batch rolls back its transactional changes and history. Confirm the state with inspect before correcting unapplied SQL and reviewing again. If the connection failed near commit, determine what committed before retrying. |

For a clean binding-only switch, verify the prior release against the same database, then route traffic back. For an already committed schema change, use a reviewed forward repair if the old release is incompatible. If recovery requires restoring a backup, stop writers, restore to an isolated database and reconcile writes since the backup before cutover. Verify the matching application revision against the restored history.

## Rehearse on disposable PostgreSQL

Run the [target switch](../packages/developer-engine/test/backend-target-history.test.ts), [drift](../packages/developer-engine/test/backend-postgres-drift.test.ts) and [migration](../packages/developer-engine/test/backend-migrations.test.ts) tests from the repository root as a non-root user on Linux or WSL. The tests use `initdb` and `pg_ctl` to start temporary clusters on private Unix sockets.

```sh
SRIJIKA_TEST_POSTGRES_BIN="$(pg_config --bindir)" \
pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts \
  test/backend-target-history.test.ts test/backend-postgres-drift.test.ts test/backend-migrations.test.ts
```
