# Start Rust or Go on SQLite and move to PostgreSQL

Choose SQLite for one local API process. It stores data in the project and needs no database server. Choose PostgreSQL for a shared database, concurrent API processes or a deployment with separate credentials for migrations and serving. Both native targets default to PostgreSQL.

| Target     | Local options                                 | Build and deployment                                                                                                                                                        |
| ---------- | --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TypeScript | [SQLite or PGlite](BACKEND_DATABASE_SETUP.md) | Node.js runs the API. A PostgreSQL server is optional.                                                                                                                      |
| Go         | SQLite                                        | Go 1.25 or newer, a C compiler and `CGO_ENABLED=1` for the SQLite build. Use a PostgreSQL workspace for the [static Go deployment](BACKEND_GO_ROLLOUT.md).                  |
| Rust       | SQLite                                        | The [Rust toolchain](BACKEND_RUST_OPERATIONS.md), a C compiler for bundled SQLite and the normal OpenSSL development files. See [Rust deployment](BACKEND_RUST_ROLLOUT.md). |

Native workspaces support SQLite in managed and hybrid mode with starter, custom or direct adapters. PGlite needs the TypeScript runtime. To test PostgreSQL-specific SQL in Go or Rust, supply a development PostgreSQL server. [Architecture-only](BACKEND_SELECTION.md#choose-a-mode) projects provide their own storage.

## Preview the workspace

Use [CLI 0.13.0](BACKEND_PATHS.md#install-the-candidate) on Linux or WSL. For a [source build](DEVELOPMENT.md), start at the repository root. If you already set `cli` in the installation shell, skip the first two lines. The CLI, the sample client check and the optional Next admin use Node.js. The compiled service runs without it.

Keep the commands in one Bash session. Set `target=go` or `target=rust`. Use a separate directory and disposable data for each run. Stop and resolve any errors before proceeding.

```sh
pnpm cli:build
cli="$PWD/packages/cli/dist/cli.mjs"
target=go
work="$(mktemp -d)"
project="$work/shop"
create=(backend workspace create "$project" --target "$target" --database sqlite --apps admin)
node "$cli" "${create[@]}" --dry-run
```

Check `driver`, `choice.target`, `migration.sql` and `migration.warnings`. Expect SQLite, Orders and the built-in account tables. The preview leaves the destination untouched. To start with a server instead, follow [direct PostgreSQL setup](#start-directly-on-postgresql).

## Apply the local migration

```sh
node "$cli" "${create[@]}"
cd "$project"
api=apps/api
cat "$api/srijika.database.json"
node "$cli" backend migrate plan "$api" --target "$target" --dry-run
node "$cli" backend migrate plan "$api" --target "$target"
```

Review `migrations/srijika/000001` under the API directory. Keep `sqlite.sql`, the PostgreSQL companion `up.sql` and `schema.json` together in version control. Applying the local migration creates `apps/api/.srijika/local-db/data.sqlite`. Check that `pending` is empty. The native process checks local history at startup. Keep the migration files with the database.

```sh
node "$cli" backend migrate apply "$api"
node "$cli" backend migrate inspect "$api"
```

## Build and save an order

The workspace includes generated operations. On a fresh checkout, [regenerate](BACKEND_GENERATION.md) with `--generator go-postgres` or `--generator rust-postgres` in the API directory. Both generators also serve SQLite workspaces. The driver comes from `srijika.database.json`. The `--managed` directory selects both the account configuration and the database. Run from the workspace root as shown, or from the API directory with `--managed .`. For an API without built-in accounts, omit `--apps admin` at creation and omit `--managed` at launch.

```sh
if [ "$target" = go ]; then
  CGO_ENABLED=1 go build -mod=readonly -o orders ./apps/api/cmd/orders
  bin=./orders
else
  cargo build --locked --manifest-path "$api/Cargo.toml" --target-dir target
  bin=./target/debug/srijika-orders
fi
export SRIJIKA_EDITOR_TOKEN="$(node -p 'require("node:crypto").randomUUID()')"
"$bin" --port 3000 --managed "$api" &
pid=$!
```

Wait for the service to print its loopback URL. Use a free port and adjust the client URL if you change it. Keep the disposable editor credential in this shell. The following function uses the generated client. Without an ID it creates an order. With an ID it reads that order.

```sh
order() {
  node --input-type=module - "$@" <<'NODE'
import { createClient } from './packages/api-client/client.mjs';
const { orders } = createClient({
  baseUrl: 'http://127.0.0.1:3000',
  headers: { authorization: 'Bearer ' + process.env.SRIJIKA_EDITOR_TOKEN },
});
const id = process.argv[2];
const { data } = id ? await orders.read({ id }) : await orders.create({ input: { note: 'Lunch' } });
if (!data.id || (id && data.id !== id) || data.note !== 'Lunch') throw Error('Unexpected order');
console.log(data.id);
NODE
}
saved="$(order)"
order "$saved"
```

You can also [serve a static admin from the native API](BACKEND_STATIC_ADMIN.md#build-the-public-files). Build the files and set `SRIJIKA_ADMIN_DIST` before starting the API.

To check account continuity, start the generated admin in a second terminal from the workspace root with `pnpm install` and `pnpm --filter admin dev --hostname 127.0.0.1 --port 3001`. Open `http://127.0.0.1:3001/admin`. Use `apps/api/.srijika/owner-setup.txt` to [set up the owner](BACKEND_ADMIN.md). Store the recovery code privately. Give a staff member [read-only admin access](BACKEND_ADMIN.md#give-a-colleague-read-only-access) using a global role with `admin.access`, `GET /api/orders` and `GET /api/orders/:id`. The member should see the saved order and receive 403 for a write.

## Review and transfer

1. Stop the admin and all writers. For the background service above, run `kill -TERM "$pid"` and `wait "$pid"`. Back up the stopped database directory, driver file, declarations and migration history together. In an existing project, review and apply outstanding **local** changes first. Confirm that a new dry run produces no SQL and that `backend migrate inspect` shows no pending versions. Refresh the backup after any local changes.
2. Provision a clean PostgreSQL database. Both `srijika_data` and `srijika_meta` must be absent. Promotion creates the schemas and history itself. Set `MIGRATION_DATABASE_URL` and a restricted `DATABASE_URL` for the same database in the migration environment. Follow the [Go](BACKEND_GO_POSTGRES.md) or [Rust](BACKEND_RUST_POSTGRES.md) connection requirements.
3. Preview the transfer while writers remain stopped.

```sh
node "$cli" backend promote "$api" --target "$target" --dry-run
```

The preview checks column types, primary keys and nullability against the applied migrations. It stops on an invalid boolean value. A non-null SQLite boolean must be the integer 0 or 1. If validation fails, keep the original file, compare the schema and values with the backup, correct the source and repeat the preview.

Match `driver`, `destination`, `target`, `rows` and `migrations` to the approved source. Review the companion SQL again. Managed resource rows replace any seed rows those scripts insert. Deploy custom objects separately and add user triggers after the transfer. Substitute the returned `reviewId` for `REVIEW_ID` only after approval. A change to the rows, migration history, target or connection URLs requires a new preview.

```sh
node "$cli" backend promote "$api" --target "$target" --review REVIEW_ID
cat "$api/srijika.database.json"
node "$cli" backend migrate inspect "$api"
```

Confirm the PostgreSQL driver, matching counts and no pending migrations. The transfer preserves UUIDs and checks foreign keys. Both database adapters preserve timestamp inputs through six fractional digits. API responses continue to display UTC milliseconds. Use the original precision for exact timestamp filters. It retains the SQLite file. The workspace's `srijika.backend.json` is the original creation recipe. Replaying it creates a new project.

Grant [runtime privileges](BACKEND_DATABASE_SETUP.md#use-separate-postgresql-roles) for Orders, including delete, and the account tables before starting the service. Keep the migration login out of the runtime. Restart the same SQLite-capable binary from the workspace root with the updated selection.

```sh
unset MIGRATION_DATABASE_URL
node "$cli" backend migrate verify "$api" --target "$target"
"$bin" --port 3000 --managed "$api" &
pid=$!
```

Once listening, run `order "$saved"`. Expect the same ID and note using the original client. Compare related records, log in with the existing accounts and recheck permissions. If an existing installation requests first-owner setup again, stop and inspect the database and account rows. Restore traffic only after verification. Remove the temporary editor credential when done.

## Start directly on PostgreSQL

In a fresh workspace, change `--database sqlite` to `--database postgres` in the preview and creation commands. Review the target's migration plan and [deploy the pending SQL](BACKEND_POSTGRES.md#review-and-deploy-a-pending-batch) with the migration role. Grant application access, then run `backend migrate verify apps/api --target "$target"` with only the runtime URL. Build the selected host and start it with the same flags. A PostgreSQL-only workspace needs a running server and skips promotion.

## Recover an interrupted transfer

| Finding                                                           | Next step                                                                                                                                                                                                                      |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Destination already has a managed schema                          | Check whether a previous attempt committed. For a new transfer choose another clean database. Leave existing data intact.                                                                                                      |
| Source changed, stale review or failed copy                       | Keep writers stopped. Reconcile the source and history. Verify that the destination is still empty before obtaining a new review ID.                                                                                           |
| Connection lost during commit or configuration update interrupted | Inspect both databases before retrying. If PostgreSQL committed, verify the expected history, counts and records. Complete the switch by setting `driver` to `postgres` in the API selection file, then repeat runtime checks. |
| Need to revert                                                    | Before new writes, restore the backed-up SQLite selection and matching local snapshot. After PostgreSQL writes, reconcile those changes first. The local file represents the cutover point.                                    |

After an unclean shutdown, inspect `apps/api/.srijika/local-db/owner.lock`. Confirm the owning process is gone before moving a stale lock aside. Recheck the local migration history before reopening the API. For custom SQL, test both engines. The SQLite adapter supports generated operations and the starter actions. PostgreSQL-specific syntax may need a separate SQLite implementation.

## Check the integration

From the repository root with both toolchains, a C compiler and PostgreSQL server tools, run as a non-root user on disposable data.

```sh
SRIJIKA_TEST_GO=1 SRIJIKA_TEST_RUST=1 SRIJIKA_TEST_POSTGRES_BIN="$(pg_config --bindir)" \
  pnpm --filter @srijika/cli exec vitest run --config vitest.config.ts test/workspace-sqlite.test.ts
```
