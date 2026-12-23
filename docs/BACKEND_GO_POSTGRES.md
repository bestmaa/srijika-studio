# Use PostgreSQL from Go

Use the [Go storage module](../packages/go-storage/go.mod) for transaction-scoped actions in a custom Go host. It requires Go 1.25 or newer. The `postgres` package uses pgx v5.13.0. Business code imports the driver-independent `storage` package.

The [generated Go binary](BACKEND_GO_SERVICE.md) and [HTTP examples](BACKEND_GO_HTTP.md) keep orders in memory. Setting `DATABASE_URL` alone leaves them unchanged. The database interface below executes SQL. For persistent CRUD and custom actions in one service, follow [Go Orders on PostgreSQL](BACKEND_GO_OPERATIONS.md).

## Prepare the database

For a test without an existing database, [run the disposable cluster suite](#test-on-disposable-postgresql). For an application, use a backup and rehearse with a staging copy first.

1. Reuse the [reviewed migration files](BACKEND_POSTGRES.md). Give only the migration job `MIGRATION_DATABASE_URL`. The Go pool never applies migrations.
2. Grant the [application role](BACKEND_DATABASE_SETUP.md#use-separate-postgresql-roles) schema usage and read access to `srijika_meta.migrations` and the managed tables. Grant only the writes needed by each operation. The action below needs `UPDATE (note)` on `srijika_data.orders`. Keep DDL and migration history writes with the migration owner. The adapter rejects superusers, roles with `CREATEDB`, `CREATEROLE`, `REPLICATION` or `BYPASSRLS` and roles with `CREATE` on either managed schema.
3. With the [repository CLI built](DEVELOPMENT.md), set `api` to the API directory containing the Go bindings and approved migrations. Inject only the restricted `DATABASE_URL`. Verify the schema, read access and history before accepting traffic.

```sh
node packages/cli/dist/cli.mjs backend migrate verify "$api" --target go
```

A Go host can also call `storage.VerifyHistory(ctx, db, expected)` with a `[]storage.Migration` containing each approved `ID` and `Checksum` in order. Use the [release files](../packages/developer-engine/src/backend/migrations.ts) as the source. This checks history only. Stop on a mismatch and [investigate drift](BACKEND_POSTGRES.md#recover-or-roll-back).

## Connect and size the pool

Create one pool per process with `postgres.FromEnv(ctx, postgres.Settings{})`. Supply `DATABASE_URL` through a secret store. Include an explicit user, password, host and database. The port defaults to 5432. URL-encode credentials and keep the URL out of logs and command arguments.

- For remote connections, use `sslmode=verify-full` with a hostname matching the certificate. The adapter enforces full certificate verification even with `sslmode=require` or an omitted mode. If needed, set `sslrootcert` to an absolute path to a trusted PEM file.
- For a local disposable cluster, a numeric loopback address such as `127.0.0.1` allows `sslmode=disable`. The hostname `localhost` requires TLS. Only `sslmode` and `sslrootcert` are accepted as URL options. Set pool limits in `postgres.Settings`.

| Field     | Zero value selects               | Accepted nonzero values |
| --------- | -------------------------------- | ----------------------- |
| `MaxSize` | 8 connections                    | 1–1024                  |
| `Wait`    | 2 seconds to obtain a connection | 1 ms–24 h               |
| `Timeout` | 10 seconds per transaction       | 1 ms–24 h               |

The initial role check also has a wait deadline. After each transaction the adapter clears session state before reuse. Keep transaction-local settings inside the transaction and avoid depending on session state across calls.

Budget connections across pools, including overlapping deployments. For example, 60 connections minus 12 reserved for maintenance and other processes leaves at most eight per pool for six simultaneous replicas.

## Run a custom action

This exercise commits a note change. Use only a disposable copy of the [Orders schema](../examples/go-orders/src/features/orders/orders.resource.ts) with a test order. Export its UUID as the `ORDER_ID` environment variable. Run the verification above first. From the repository root, copy the source module to a temporary directory.

```sh
repo="$PWD"
work="$(mktemp -d)"
cp -R packages/go-storage "$work/storage"
mkdir -p "$work/storage/cmd/note"
cd "$work/storage/cmd/note"
```

Save this as `change.go`. In a service, call the action only after authenticating the caller, checking permission for the specific order and validating the note. Custom SQL bypasses generated policies. Bind values as parameters and select only public fields.

```go
package main

import (
    "context"

    "github.com/bestmaa/srijika-studio/packages/go-storage"
)

func changeNote(ctx context.Context, db storage.Database, id, note string) (storage.Row, error) {
    var result storage.Row
    err := db.Transaction(ctx, func(tx storage.Transaction) error {
        const sql = "UPDATE srijika_data.orders SET note = $2 WHERE id = $1 " +
            "RETURNING id, note, paid, amount, placed"
        rows, err := tx.Query(sql, storage.UUID(id), note)
        if err != nil {
            return err
        }
        if len(rows) == 0 {
            return storage.ErrMissing
        }
        result = rows[0]
        return nil
    })
    if err != nil {
        return nil, err
    }
    return result, nil
}
```

Save the host as `main.go` in the same directory.

```go
package main

import (
    "context"
    "encoding/json"
    "fmt"
    "os"

    "github.com/bestmaa/srijika-studio/packages/go-storage/postgres"
)

func run(ctx context.Context) error {
    db, err := postgres.FromEnv(ctx, postgres.Settings{})
    if err != nil {
        return err
    }
    defer db.Close()
    row, err := changeNote(ctx, db, os.Getenv("ORDER_ID"), "Ready")
    if err != nil {
        return err
    }
    return json.NewEncoder(os.Stdout).Encode(row)
}

func main() {
    if run(context.Background()) != nil {
        fmt.Fprintln(os.Stderr, "Check the database configuration and test order ID.")
        os.Exit(1)
    }
}
```

Run in the same shell with the runtime URL and test ID set.

```sh
GOWORK=off go run -mod=readonly . && cd "$repo"
```

Check the returned ID and `"note":"Ready"`. The private `internal_note` stays hidden. For the running application, pass the request context into `changeNote` and share the pool. Stop accepting requests, drain active work and call `db.Close()` on shutdown.

## Transaction and error handling

- Use the supplied `tx` only within the callback. Run one trusted SQL statement per call, starting with `SELECT`, `INSERT`, `UPDATE`, `DELETE` or `WITH`. Use `Query` for rows and `Exec` for affected counts. Return errors and leave commit and rollback to the adapter. A failed statement prevents commit even when a callback ignores its error.
- Bind `nil` to clear a nullable column. Omit the assignment to leave it unchanged. Supported inputs include `string`, `bool`, `int32`, `int64`, `[]byte`, `json.RawMessage`, `storage.UUID` and `storage.Timestamp`. Use RFC 3339 timestamps with a timezone.
- A `storage.Row` maps column names to values. SQL null becomes `nil`, UUIDs are lowercase strings, `timestamptz` uses UTC milliseconds, `integer` uses `int32` and `bigint` uses a decimal string. Binary and JSON values use `[]byte` and `json.RawMessage`.
- Use [`storage.Status(err)`](../packages/go-storage/status.go) for the HTTP status. Supply your own safe public error message. Missing records map to 404. Unique, foreign key and check constraint conflicts map to 409. A pool acquisition timeout returns 503. An expired transaction returns 504.
- Cancellation before commit rolls back the callback's changes. A lost response during commit can leave the outcome unknown. Read the record before retrying. External effects require separate recovery.

## Read an external table

Start with the current source checkout. Follow the [composite key rehearsal](BACKEND_DISCOVERY.md#include-a-composite-key), verify the baseline and connect the pool with a dedicated role that has schema usage and read access only. The external owner maintains the schema. Skip managed migrations for that table. Check access to the requested order in your Go host before calling this function. It takes an active transaction and selects only the exposed column.

```go
func lineTags(tx storage.Transaction, order string, line int64) (storage.Array, error) {
    const sql = "SELECT tags FROM ONLY legacy.lines WHERE order_id=$1 AND line_no=$2"
    rows, err := tx.Query(sql, storage.UUID(order), line)
    if err != nil {
        return storage.Array{}, err
    }
    if len(rows) == 0 {
        return storage.Array{}, storage.ErrMissing
    }
    tags, ok := rows[0]["tags"].(storage.Array)
    if !ok {
        return storage.Array{}, storage.ErrDatabase
    }
    return tags, nil
}
```

For the demo, pass order `00000000-0000-4000-8000-000000000001` and line `9007199254740993`. Expect `tags.Elements` to contain `"sample"` and `nil`. The sample requires a non-null tags value. For nullable results, handle a `nil` cell before the type assertion. Keep BIGINT path parameters as decimal strings until you parse them with `strconv.ParseInt(value, 10, 64)`. Avoid converting through a JavaScript number.

### Bind arrays and keep data exact

Bind `storage.Array{Elements: []any{"new", nil, "NULL"}}` to `$1::text[]`. Bind `storage.Array{}` for an empty array and `nil` for SQL NULL. Each non-null element must have the same supported Go scalar type. Bind `int64` to BIGINT, `[]byte` to BYTEA and `json.RawMessage` to JSONB. A JSON document containing `null` stays distinct from a SQL NULL element.

Arrays of `uuid`, `text`, `integer`, `bigint`, `boolean`, `timestamptz`, `jsonb` and `bytea` return a [storage.Array](../packages/go-storage/array.go). Elements follow scalar result conventions, with UTC timestamps retaining PostgreSQL microseconds. The `Dimensions` slice preserves each axis length and lower bound in row-major order. For a flat list, omit dimensions when binding. For other shapes provide `[]storage.Dimension` and exactly the product of the lengths in `Elements`. Validate the shape before projecting an array into an existing HTTP response. When rebinding a result, convert decimal strings back to `int64`, UUID strings to `storage.UUID` and timestamps to `storage.Timestamp`.

## Replace the driver

Implement the [two interfaces](../packages/go-storage/storage.go) in your driver package.

- `storage.Database` provides `Transaction(context.Context, func(storage.Transaction) error) error` and `Close()`.
- `storage.Transaction` provides `Query(string, ...any) ([]storage.Row, error)` and `Exec(string, ...any) (int64, error)`.

Bind each call to the transaction context, map errors to [stable faults](../packages/go-storage/fault.go) and preserve row conversions. Roll back on failure or cancellation and release the connection on every exit.

Change the pool construction in `main.go`, keep `change.go` unchanged and repeat the same write and rollback checks. The sample SQL targets PostgreSQL.

## Test on disposable PostgreSQL

From the repository root on Linux or WSL, use a non-root account with Go, [workspace dependencies](DEVELOPMENT.md) and PostgreSQL server tools. The [integration suite](../packages/developer-engine/test/backend-go-postgres.test.ts) starts its own temporary cluster.

```sh
SRIJIKA_TEST_GO=1 SRIJIKA_TEST_POSTGRES_BIN="$(pg_config --bindir)" \
pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts \
  test/backend-go-postgres.test.ts
```

Confirm the database case ran. It reads Go writes through the TypeScript service and checks constraints, rollback, cancellation, lock contention, connection reuse and pool limits.
