# Use PostgreSQL from a Python service

Keep the same resources, application hooks and migration files when switching hosts. The optional `Postgres` repository runs synchronous operations against PostgreSQL. A driver stays behind the repository interface. Neither generation nor the default in-memory service imports an installed database driver.

## Connect the Orders example

Follow [Generate a Python service](BACKEND_PYTHON_SERVICE.md) through the first generation. Keep its `cli`, `work`, `api` and `output` shell variables. Use a disposable PostgreSQL database and separate migration and runtime logins for this exercise. Supply passwords through your local secret manager.

Set `MIGRATION_DATABASE_URL` **only in the migration job**. For a new database, review the numbered SQL and schema snapshot before applying them.

```sh
node "$cli" backend migrate plan "$api" --target python
node "$cli" backend migrate inspect "$api"
node "$cli" backend migrate apply "$api"
node "$cli" backend migrate inspect "$api"
```

For pending changes that require a review ID, follow [migration review](BACKEND_POSTGRES.md). For an existing managed database, copy its reviewed migration directory into the new release. A host-only switch should produce no SQL. Check that the applied history also matches before sending traffic.

```sh
node "$cli" backend migrate plan "$api" --target python --dry-run
```

Have the database owner grant the existing restricted login access to the example. Adjust the role name and table list to your application.

```sql
GRANT USAGE ON SCHEMA srijika_data, srijika_meta TO orders_runtime;
GRANT SELECT ON srijika_meta.migrations TO orders_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON srijika_data.orders TO orders_runtime;
```

The Python provider rejects a superuser, database or role creator, replication or row-security bypass role, permission to create objects in the managed schemas and write access to the migration ledger. A read-only deployment can grant just schema usage and the two reads. Writes lock individual records using `FOR UPDATE` and require update privileges as well as the chosen mutation.

The provider checks the full managed schema and history at startup. A table with no generated routes still receives column and constraint checks through the catalog. The provider blocks direct transactions on that table and needs no read grant on its data. The separate CLI command `migrate verify` checks read access to **every** managed table. If you use hidden tables, run this command with a dedicated verification login that has those read permissions.

In the runtime environment, supply **only** `DATABASE_URL`. Use `postgresql://USER:PASSWORD@127.0.0.1:5432/DB?sslmode=disable` with URL-encoded credentials for a disposable loopback database. Plain connections are restricted to `127.0.0.1` and `::1`. Remote connections use `sslmode=verify-full`. Configure trusted certificates in the driver's normal location or use an absolute `sslrootcert` path in the URL. Leave `PGSERVICE` and `PGHOSTADDR` unset. Other URL options are rejected.

```sh
unset MIGRATION_DATABASE_URL
node "$cli" backend migrate verify "$api" --target python
python3 -m venv "$work/pg-env"
python="$work/pg-env/bin/python"
"$python" -m pip install 'psycopg[binary]==3.3.10' 'psycopg_pool==3.3.4'
export PYTHONPATH="$output:$api/src"
"$python" -B - "$api" <<'PY'
from pathlib import Path
import sys
from srijika_service import ROUTES, Request, create_service
from srijika_service.postgres import Postgres

with Postgres(Path(sys.argv[1]), ROUTES, pool_size=4, timeout=5) as database:
    service = create_service(database)
    reply = service.dispatch(Request("GET", "/api/orders", {"authorization": "Bearer demo"}))
    assert reply.status == 200
    print(reply.status)
PY
```

The bearer value belongs to the local example. Replace its authentication and authorization before deployment. Ship the generated package, trusted application modules and reviewed migration files. No CLI process is needed to serve requests. Keep the repository open for the host lifetime and close it after draining requests. Each worker process owns a pool. Budget connections across workers. Defaults are eight connections and five seconds for pool acquisition and each statement.

## Transactions and provider replacement

A request reads the current record inside its transaction. An action gets an isolated row and typed inputs. On success the validated replacement is written before commit. Cancellation detected before commit, rejected actions and database errors roll back the transaction. External work such as sending a receipt requires its own delivery strategy. Keep slow network calls outside locked actions.

The generated dispatcher maps permission failures to 403, conflicting writes to 409 and pool exhaustion to 503 without returning SQL messages. It preserves nullable fields and uses canonical UUIDs, signed 32-bit integers and UTC timestamps with millisecond precision. Lists currently materialize a full resource before the shared filtering and pagination step. Use a bounded dataset for this provider.

To switch a driver or ORM, implement `Repository.transaction(resource)` as a context manager yielding a mutable mapping of UUID strings to complete rows. Retain private fields inside the transaction. Lock records before changes, write replacements atomically, roll back on exceptions and reject use after exit. Optionally implement `transaction_for(resource, *, write)` to separate read-only access. Declare `constraints = True` only when the provider enforces the declared unique and foreign keys. Pass the new provider to `create_service(provider)` with the same resources and hooks.

Run the same [repository checks](../packages/developer-engine/test/python-postgres.py) with the candidate provider. The suite compares the in-memory and PostgreSQL behavior, overlapping writes, private field projection, rollback, read-only access, pool saturation and catalog drift. From a repository checkout with development dependencies, use a PostgreSQL installation that allows unprivileged temporary clusters.

```sh
SRIJIKA_TEST_PYTHON="$python" SRIJIKA_TEST_POSTGRES_BIN="$(pg_config --bindir)" \
  pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts test/backend-python-postgres.test.ts
```

## Read a reviewed external table

Follow [Discover existing PostgreSQL tables](BACKEND_DISCOVERY.md) in a separate API directory. Give the external table the resource name `old_orders` in `mapping.json`, keeping `id` private and exposing only `note`. Use the exact schema and table names from the discovery example. A resource can have only one owner.

```sh
node "$cli" backend discover "$api" --schemas legacy --map mapping.json --json
node "$cli" backend discover "$api" --schemas legacy --map mapping.json --adopt REVIEW_ID --json
node "$cli" backend discover "$api" --verify --json
```

Replace `REVIEW_ID` with the reviewed preview ID. Keep that ID in trusted deployment configuration. Run verification before every switch. Adoption stores a local baseline and leaves the schema and migrations with their original owner.

```python
from pathlib import Path
from srijika_service.postgres import Postgres

def reviewed_note(root: Path, review_id: str, uid: str) -> dict[str, object] | None:
    with Postgres(root, ()) as database:
        return database.mapped_read("old_orders", uid, review_id=review_id)
```

This standalone lookup uses the already installed service package, an adoption-only directory and a restricted login with schema usage and table read access. Authorize callers in trusted server code before using it. The lookup rechecks the live fingerprint in a read-only transaction, selects only explicitly exposed fields and returns `None` for an absent row. No route or write API is created. Use `ROUTES` instead of `()` when the same directory also contains managed API resources.

## Roll back a host change

Drain writes, stop the new host and close its pools. Compare existing rows, constraints, checksums and application results with the rehearsal. Return traffic to the previous application revision after verifying it against the same database and migration history. A host-only rollback needs no SQL. If a schema or external owner changed independently, pause the switch and review a separate recovery plan with that owner.
