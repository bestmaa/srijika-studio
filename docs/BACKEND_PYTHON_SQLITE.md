# Start Python on SQLite and transfer to PostgreSQL

Use SQLite for a single local API process. The generated Python adapter uses the standard library, acquires the same project lock as the CLI and writes to `.srijika/local-db/data.sqlite`. It opens an existing migrated file. A missing config, pending migration or incompatible schema stops startup.

The same Python entry point follows the active driver in `srijika.database.json`. A reviewed transfer selects PostgreSQL after copying and checking the data. The SQLite file stays in place. Stop all writers during the transfer and keep an independent backup.

## Start a local project

Use Bash from the repository root with [workspace tools](DEVELOPMENT.md), Python 3.11+ and a Python build with SQLite 3.37+ for strict tables. Run the steps in one shell. The [Orders source](../examples/python-orders/src/features/orders/orders.resource.py) uses a local demonstration credential. Replace it with real authentication before deployment.

```sh
python3 -c 'import sqlite3; print(sqlite3.sqlite_version)'
pnpm cli:build
cli="$PWD/packages/cli/dist/cli.mjs"
work="$(mktemp -d)"
api="$work/api"
mkdir "$api"
cp -R examples/python-orders/src examples/python-orders/srijika.bindings.json "$api/"
node "$cli" backend init "$api" --database sqlite
node "$cli" backend migrate plan "$api" --target python
node "$cli" backend migrate inspect "$api"
node "$cli" backend generate "$api" --generator python --json > "$work/plan.json"
cat "$work/plan.json"
```

For an existing Python project, set `api` to its API directory and keep its own sources, bindings and migrations. Initialize SQLite only on a fresh project. Stop on generation conflicts. Review the output directory and the paired `sqlite.sql`, `up.sql` and `schema.json` under `migrations/srijika`. Apply the migration and the exact generator plan you reviewed.

```sh
node "$cli" backend migrate apply "$api"
plan="$(node -p 'require(process.argv[1]).planId' "$work/plan.json")"
node "$cli" backend generate "$api" --generator python --apply "$plan"
py=python3
```

## Create an order and reopen it

The function below opens a fresh Python process on each call. It uses the same generated routes, application code and client inputs on both databases. In a server, keep the repository open for the lifetime of the host. Close the host before exiting the repository context.

```sh
order() {
  "$py" -I -B - "$api" "$@" <<'PY'
from pathlib import Path
import sys

root = Path(sys.argv[1]).resolve()
sys.path[:0] = [str(root / ".srijika/generated/backend/python"), str(root / "src")]
from srijika_service import ROUTES, Request, create_service
from srijika_service.sqlite import open_local

headers = {"authorization": "Bearer demo"}
with open_local(root, ROUTES) as database:
    service = create_service(database)
    if len(sys.argv) == 2:
        made = service.dispatch(Request("POST", "/api/orders", headers, {"note": "Lunch"}))
        assert made.status == 201
        key = made.body["data"]["id"]
        updated = service.dispatch(Request("PATCH", "/api/orders/" + key, headers, {"amount": 1250}))
        assert updated.status == 200
    else:
        key = sys.argv[2]
    reply = service.dispatch(Request("GET", "/api/orders/" + key, headers))
    assert reply.status == 200
    row = reply.body["data"]
    assert row["id"] == key and row["amount"] == 1250 and row["note"] == "Lunch"
    print(key)
PY
}
saved="$(order)"
order "$saved"
```

Keep the printed UUID. Within a SQLite process the provider serializes transactions. A write uses `BEGIN IMMEDIATE`. An exception aborts the transaction. A row mapping is valid only on the owning thread and inside that transaction. For several workers, use PostgreSQL.

## Transfer checklist

1. Stop the API, workers and any CLI operations. Back up the closed project, including the local database directory, current driver config and migrations. Protect that backup like production data. Do not commit it.
2. Confirm `backend migrate inspect` has no pending changes. Reconcile source counts, account flags, foreign keys and totals. Keep the matching PostgreSQL migrations. The shared planner copies managed rows, including private columns. Migrate custom tables, triggers or external files separately.
3. Choose a clean PostgreSQL database. Provision [separate logins](BACKEND_DATABASE_SETUP.md#use-separate-postgresql-roles). Supply `MIGRATION_DATABASE_URL` and `DATABASE_URL` through your secret store in the transfer shell. Both must point to the same database. Use a restricted runtime role and certificate verification. The local test permits `sslmode=disable` only for a loopback IP.
4. Install the PostgreSQL provider dependencies in a private environment. Review the destination, target, migration count, table counts and companion SQL before applying.

```sh
python3 -m venv "$work/venv"
py="$work/venv/bin/python"
"$py" -m pip install 'psycopg[binary]==3.3.10' 'psycopg_pool==3.3.4'
node "$cli" backend promote "$api" --target python --dry-run
```

Replace `REVIEW_ID` with the returned `reviewId`. A change to records, history, target, database or URLs requires a fresh review. Existing managed destination schemas stop the transfer. No tables in an existing installation are replaced.

```sh
node "$cli" backend promote "$api" --target python --review REVIEW_ID
node "$cli" backend migrate inspect "$api"
cat "$api/srijika.database.json"
```

Confirm the driver is `postgres` and the counts agree. With the migration login grant the runtime role schema usage, read access to the migration ledger and only the required table privileges. For the example, replace `orders_runtime` with the provisioned role.

```sql
GRANT USAGE ON SCHEMA srijika_data, srijika_meta TO orders_runtime;
GRANT SELECT ON srijika_meta.migrations TO orders_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON srijika_data.orders TO orders_runtime;
```

Remove the migration credential from the runtime environment. Verify the same UUID, amount, account status, relationships and business totals before accepting writes.

```sh
unset MIGRATION_DATABASE_URL
node "$cli" backend migrate verify "$api" --target python
order "$saved"
```

## Recover safely

- **Busy project** — stop the owning process. Only after confirming it has exited, move a stale `.srijika/local-db/owner.lock` aside. Recheck history before serving.
- **Failed or interrupted transfer** — keep writes stopped and inspect both the config and PostgreSQL. If the transaction rolled back and SQLite remains selected, correct the error and repeat the preview. A stale or incompatible history requires investigation before retrying.
- **Committed destination with an old local selection** — a process can stop between the PostgreSQL commit and config replacement. Verify the destination history, counts, IDs, links and totals. If they match, follow the CLI recovery message and set the existing config's driver to `postgres`. Run the runtime verification before opening traffic. Never repeat the import into that database.
- **Rollback** — before any PostgreSQL writes, restore the backed-up SQLite selection and verify the retained source. After new writes, reconcile them before switching back. The local file is a point-in-time copy and receives no PostgreSQL changes.

## Rehearse on disposable databases

Run from the repository root as a non-root user with the Python environment above and PostgreSQL server tools installed.

```sh
SRIJIKA_TEST_PYTHON="$py" SRIJIKA_TEST_POSTGRES_BIN="$(pg_config --bindir)" \
  pnpm --dir packages/developer-engine exec vitest run --config vitest.config.ts test/backend-python-sqlite.test.ts
```

The rehearsal uses a temporary cluster, interrupts a transfer, checks refusal of an occupied destination and verifies one generated Fetch client across both databases. Omit `SRIJIKA_TEST_POSTGRES_BIN` for the SQLite-only checks.
