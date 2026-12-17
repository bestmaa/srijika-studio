# Use PostgreSQL from Rust

The [`srijika-storage` crate](../crates/backend-storage/Cargo.toml) provides transaction-scoped database access for a custom Rust host. Its default `postgres` feature uses `deadpool-postgres` for pooling and `tokio-postgres` for queries. The [generated Rust service](BACKEND_RUST_SERVICE.md) and [HTTP starter](BACKEND_RUST_HTTP.md) still use their in-memory repository. Setting a database URL alone leaves those examples unchanged.

For a full application using these transactions, see [Rust Orders on PostgreSQL](BACKEND_RUST_OPERATIONS.md).

## Prepare the database

1. Keep the [same reviewed migration history](BACKEND_POSTGRES.md) when changing backend targets. Back up the database, rehearse the switch on a copy and give only the migration job `MIGRATION_DATABASE_URL`. The Rust adapter never applies SQL migrations.
2. Grant the [runtime role](BACKEND_DATABASE_SETUP.md#use-separate-postgresql-roles) schema usage, read access to migration history and the managed tables, and just the writes the application needs. Keep DDL privileges with the migration owner.
3. Run the read-only check below from a [source checkout](DEVELOPMENT.md) with a built CLI. Set `api` to the directory containing the original migrations and Rust bindings. Inject only the runtime `DATABASE_URL` into this check and the service. Verify the applied versions before serving requests.

```sh
node packages/cli/dist/cli.mjs backend migrate verify "$api" --target rust
```

The Rust host can also call `srijika_storage::verify_history(&db, &expected).await?` at startup. Supply all approved `(String, String)` pairs of migration ID and checksum in ascending ID order from the release files. The [migration reader](../packages/developer-engine/src/backend/migrations.ts) hashes the exact `schema.json` bytes, one zero byte and the `up.sql` bytes with SHA-256. A mismatch returns `Fault::Drift`. This check compares history only. The CLI check above also inspects the live schema.

## Configure the pool

Create one pool per application process. Read the runtime URL with `Postgres::from_env(settings)?`. Keep credentials out of source, command arguments and logs.

Use `sslmode=require` for a remote or untrusted connection and a DNS name matching the server certificate. The adapter verifies TLS through `native-tls` and rejects remote `sslmode=disable`. Configure trust for the server's certificate authority in the host's system roots. A failed TLS handshake ends the connection attempt. Only absolute Unix socket paths and numeric loopback addresses support plaintext connections. A hostname such as `localhost` requires TLS.

| `Settings` field | Default    | Purpose                                               |
| ---------------- | ---------- | ----------------------------------------------------- |
| `max_size`       | 8          | Maximum connections per pool                          |
| `wait`           | 2 seconds  | Time to acquire a connection, including establishment |
| `timeout`        | 10 seconds | Transaction deadline after checkout                   |

Choose a pool size from 1 to 1024 and durations from 1 ms to 24 hours. Budget connections across all replicas, including temporary overlap during deployment. For example, with 60 available connections and 12 set aside for migrations and other processes, six concurrent replicas can each use at most eight. Lower the limit if another pool shares that budget.

## Write a custom action

In a Rust application next to the source checkout, add the local dependency to `Cargo.toml`. Run the host on Tokio. This crate is available from source.

```toml
[dependencies]
srijika-storage = { path = "../srijika-studio/crates/backend-storage" }
tokio = { version = "1", features = ["macros", "rt-multi-thread", "time"] }
```

This example updates a single [Orders](../examples/rust-orders/src/features/orders/orders.resource.ts) note. Call it only after authenticating the user, authorizing access to that order and validating the input. The storage layer executes trusted SQL directly. Bind values as parameters and keep table and column names fixed.

```rust
use srijika_storage::{Database, Fault, Param, Postgres, Result, Row, Settings};

fn connect() -> Result<Postgres> {
    Postgres::from_env(Settings::default())
}

async fn change_note(db: &impl Database, id: String, note: String) -> Result<Row> {
    db.transaction(|tx| {
        Box::pin(async move {
            let sql = "UPDATE srijika_data.orders SET note = $2 WHERE id = $1
                       RETURNING id, note, paid, amount, placed";
            let params = [Param::Uuid(id), Param::Text(note)];
            let mut rows = tx.query(sql, &params).await?;
            rows.pop().ok_or(Fault::Missing)
        })
    })
    .await
}
```

Call `connect()?` once at startup and pass the shared pool to `change_note(&db, id, note).await`. The explicit projection keeps `internal_note` private. Start each statement with `SELECT`, `INSERT`, `UPDATE`, `DELETE` or `WITH`. Use `tx.execute` for a statement that returns only an affected row count. Await each statement on the same `tx` and propagate errors with `?`. The adapter commits on success and rolls back on error. Leave transaction control to the adapter. If a statement fails, the adapter rejects the transaction even if the callback catches that failure and returns success.

`Row` is a map of column names to JSON values. A selected SQL null becomes JSON null. To clear a nullable column, pass `Param::Null`. Omit that assignment to leave its previous value intact. UUIDs are lowercase, `timestamptz` uses UTC milliseconds, `bigint` uses a decimal string and `bytea` uses an array of byte values.

## Handle failure and shutdown

Use `Fault::status()` to select an HTTP status and return a safe message. A missing order produces 404. Unique and foreign key violations remain distinct faults with status 409. Pool exhaustion returns `Busy` (503), and an expired transaction returns `Timeout` (504).

Cancel an in-flight operation by dropping its future. Before commit, the adapter requests PostgreSQL cancellation and discards the interrupted connection. A lost acknowledgement during commit can leave the outcome unknown. Read the affected record before retrying a write. On shutdown, stop accepting work, drain in-flight transactions and call `db.close()`.

## Replace the driver

1. Set `default-features = false` on the `srijika-storage` dependency. Use `cargo tree` in the host project to check that the original drivers are absent.
2. Implement the [`Database` and `Transaction` traits](../crates/backend-storage/src/contract.rs) in the host. Keep driver types, connection management and error translation behind those traits. Preserve parameter binding, cancellation, rollback and cleanup.
3. Replace the `Postgres` import and `connect` function. Pass the new database implementation to the unchanged `change_note` action. Test the same parameters and returned row with both drivers. SQL in this example targets PostgreSQL.

## Test against a disposable cluster

Run the [Rust storage integration test](../packages/developer-engine/test/backend-rust-postgres.test.ts) from the repository root as a non-root user on Linux or WSL. Install the pinned Rust toolchain, workspace dependencies and PostgreSQL server tools first. Linux builds with native TLS also need a C compiler, pkg-config and OpenSSL development headers.

```sh
SRIJIKA_TEST_RUST=1 SRIJIKA_TEST_POSTGRES_BIN="$(pg_config --bindir)" \
pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts \
  test/backend-rust-postgres.test.ts
```

Check that the test for pooled Rust writes ran. It compares the [Rust verifier](../crates/backend-storage/examples/verify/main.rs) with a read-only TypeScript client after writes, conflicts, rollback, concurrent updates, cancellation and pool reuse. It also checks that the migration history stays unchanged.
