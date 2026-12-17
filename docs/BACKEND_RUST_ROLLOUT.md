# Rehearse a Rust release and rollback

Treat [Rust Orders](../examples/rust-postgres/README.md) as a **release candidate**. Hono remains the default. Rehearse with the existing client, the same public origin and a private copy of the database. A runtime-only switch must require **zero migration changes**.

See [the three-target compatibility table](BACKEND_GO_ROLLOUT.md#three-target-compatibility) when switching between Hono, Rust and Go.

## Support matrix

| Component       | Verified configuration                                                 | Limits                                                                                                                            |
| --------------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| API             | Linux x86-64, Rust release binary, loopback HTTP and direct calls      | The API runs without Node.js. Use a local HTTPS proxy for public traffic.                                                         |
| Storage         | PostgreSQL 18, reviewed Srijika migrations, restricted runtime role    | This host requires PostgreSQL. It never applies migrations.                                                                       |
| Identity and UI | Managed sessions, roles and a separately built Next admin              | The admin and build tools still require Node.js. The API-only image runs the bearer example without local identity routes.        |
| Container       | Docker 29.1.3, Linux glibc, read-only scratch image, UID and GID 65532 | The recipe uses host networking and a Linux host trust bundle. Other platforms and container networks need separate verification. |

The exercise covers the sample's Orders and Items declarations. Replace example tokens, the staff filter and the local shipping calculation before deployment. Check any custom integrations and permissions separately.

## Build and verify the candidate

From a [source checkout](DEVELOPMENT.md), follow [Generate and build](BACKEND_RUST_OPERATIONS.md#generate-and-build). Keep `cli`, `work`, `api` and `bin` in the same shell. Review the Rust generation plan before applying it. Build with `cargo build --locked --release`. Keep the approved declarations, lockfile, migrations and previous executable with the release.

- For an empty API-only test, [prepare a disposable database](BACKEND_RUST_OPERATIONS.md#prepare-a-disposable-database) once. Set `target=rust`.
- For the [managed example](BACKEND_RUST_IDENTITY.md#connect-a-managed-workspace), set `api="$managed"` and `target=typescript`. Use that workspace's complete migration history, including accounts and sessions. The target selects the declarations for the CLI check. The executable still runs Rust.

On a populated copy, retain the existing migrations. Check [public compatibility](BACKEND_PUBLIC_API.md#roll-out-another-backend) against the approved client. Use only the restricted `DATABASE_URL` for the following commands. Require `id: null`, empty SQL and `verified: true`. If any check fails, stop and review the [database differences](BACKEND_POSTGRES.md#verify-before-serving).

```sh
node "$cli" backend migrate plan "$api" --target "$target" --dry-run
node "$cli" backend migrate verify "$api" --target "$target"
```

### Pin the expected history

Build the file from **approved migration files** in the release checkout. Never copy expected checksums from the database being evaluated. Use a fresh output path.

```sh
history="$work/history.json"
node --experimental-strip-types examples/rust-postgres/release/history.ts "$api" > "$history" &&
  chmod 0644 "$history"
```

Check that the command succeeded. The [history tool](../examples/rust-postgres/release/history.ts) reads `migrations/srijika/000001/schema.json` and `up.sql`, then each consecutive migration. It hashes the UTF-8 schema, a zero byte and the SQL with SHA-256. Each source file may be up to 2 MiB. Finish any pending migration generation first.

The result is a nonempty JSON array of `[id, checksum]` string pairs, at most 1 MiB. IDs have six digits and checksums have 64 lowercase hexadecimal characters. Deploy the file read-only. `SRIJIKA_HISTORY_FILE` takes an absolute path. Rust reads it once at startup and refuses to serve if the file is invalid, the database is unreachable or history differs. Restart after changing the approved file.

## Deploy one instance

Inject `DATABASE_URL` and a disposable `SRIJIKA_READER_TOKEN` through the runtime environment for the bearer example. Keep migration credentials out of the process. Configure [database TLS](BACKEND_RUST_POSTGRES.md#prepare-the-database). Start one of the following options on a free port.

```sh
SRIJIKA_HISTORY_FILE="$history" "$bin" --port 3000
```

For managed sessions, append `--managed "$api"` and follow [the admin setup](BACKEND_RUST_IDENTITY.md#connect-a-managed-workspace). Keep the public host, cookie settings and mount unchanged.

### API-only container

Run the [image builder](../examples/rust-postgres/release/image.ts) only on a trusted local Linux binary. It uses `ldd` to collect the loader and shared libraries, and includes `/etc/ssl/certs/ca-certificates.crt`. Use a PostgreSQL TCP address reachable from the Docker host. The host's Unix socket is outside the image.

```sh
node --experimental-strip-types examples/rust-postgres/release/image.ts "$bin" srijika-orders:rc
docker run --detach --name srijika-orders-rc --network host \
  --read-only --cap-drop ALL --security-opt no-new-privileges \
  --mount "type=bind,src=$history,dst=/history.json,readonly" \
  -e SRIJIKA_HISTORY_FILE=/history.json -e DATABASE_URL -e SRIJIKA_READER_TOKEN \
  srijika-orders:rc --port 3000
```

### Admit traffic

From the same host, check readiness before routing requests to the candidate.

```sh
curl --fail --silent --show-error --include http://127.0.0.1:3000/readyz
```

Expect HTTP 200 and `{"ready":true}`. A failed history check, a three-second probe timeout or unavailable request capacity returns 503 with `{"ready":false}`. Keep that instance out of rotation. If the optional history variable is unset, startup defers the database check and the probe only checks for a readable, nonempty migration table. Always run the CLI schema verification separately.

Each handled HTTP request gets a server-generated `x-request-id`. Match this UUID to the single stderr event with `request_id`, `status` and `duration_ms`. Keep credentials, URLs, cookies and bodies out of proxy logs too. Compare existing customer and staff requests on both hosts, including denied requests. Move a small portion of traffic first and check errors and latency before increasing it.

## Rehearse recovery and switch back

1. Before cutover, restore a protected backup into a separate empty database. The example uses two preconfigured PostgreSQL service profiles. Verify the destination and provision its roles first. Protect dumps as carefully as the live database.

   ```sh
   umask 077
   pg_dump --format=custom --dbname='service=orders_stage' --file="$work/orders.dump"
   pg_restore --exit-on-error --single-transaction --dbname='service=orders_restore' "$work/orders.dump"
   ```

2. Compare schema, migration checksums, table counts and known order IDs and values. Rehearse the switch on that copy. Keep production writers away from it. On failed readiness, leave traffic on Hono. For a live regression, verify the previous release against the current database, stop sending new work to Rust and return traffic to Hono.
3. Send SIGTERM and wait for in-flight writes and a clean exit. For the container, use `docker stop --time 15 srijika-orders-rc`. Check the stored result of an interrupted write before retrying. Reconcile the change against the original counts, including any legitimate concurrent writes.
4. Recheck the original client, account sessions, denials and audit records. A runtime-only rollback keeps the current data. Restoring old data can lose new writes and revive revoked sessions. If data recovery is necessary, [restore separately and reconcile](BACKEND_POSTGRES.md#recover-or-roll-back).

## Repeat the release checks

Use a non-root Linux account with the checkout dependencies, C compiler, pinned Rust toolchain, OpenSSL development headers, PostgreSQL server and backup tools, Docker and Playwright Chromium. Run on disposable data.

```sh
pnpm cli:build
export SRIJIKA_TEST_RUST=1 SRIJIKA_TEST_DOCKER=1
export SRIJIKA_TEST_POSTGRES_BIN="$(pg_config --bindir)"
export CARGO_TARGET_DIR="$(mktemp -d)"
pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts \
  --maxWorkers=1 test/backend-rust-readiness.test.ts test/backend-rust-rollout.test.ts
node --experimental-strip-types tests/e2e/rust-owner.ts "$CARGO_TARGET_DIR/release/srijika-orders"
```

Require all cases to run. These are the reference results to reproduce.

| Check                                                                                           | Observed result                                                                                                                                                                                                                                                              |
| ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Native and container probes](../packages/developer-engine/test/backend-rust-readiness.test.ts) | Invalid history refused startup. A running instance reported 200, then 503 on drift, then 200 after recovery. Request IDs matched redacted events. The container had no Node executable.                                                                                     |
| [Clean and populated restores](../packages/developer-engine/test/backend-rust-rollout.test.ts)  | The public OpenAPI files matched byte for byte. The original client worked on both hosts. Owner and list-only staff sessions, paginated records, alias reads and 400/403 replies matched. Schema and history stayed unchanged.                                               |
| [In-flight cancellation](../packages/developer-engine/test/rust-rollout-postgres.ts)            | Rust stopped accepting connections, drained the blocked write and exited cleanly. After switching back, a retry returned the same cancellation. Two orders remained. The affected row had `cancel_count=1` and `shipping_cents=110`. Other table counts and digests matched. |
| [Separate admin](BACKEND_RUST_PERMISSIONS.md#verify-the-result)                                 | The owner could edit roles, the staff session reflected revocation, and restricted fields stayed hidden.                                                                                                                                                                     |

The cancellation action checks its persisted status. Other operations need their own retry strategy, particularly when a transaction triggers an external effect.
