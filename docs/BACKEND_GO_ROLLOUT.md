# Deploy Go Orders and switch runtimes

Use one PostgreSQL staging copy, one client and one public origin for the rollout. Keep the previous server available. **Switching only the runtime must produce no SQL and leave migration history unchanged.**

## Three-target compatibility

This comparison covers the Orders release examples on Linux with PostgreSQL. Hono remains the default. Treat both native examples as release candidates.

| Capability        | TypeScript with Hono                                                      | Rust Orders                                          | Go Orders                       |
| ----------------- | ------------------------------------------------------------------------- | ---------------------------------------------------- | ------------------------------- |
| API process       | Node.js                                                                   | Release executable                                   | Static Go executable            |
| Existing clients  | Reference Fetch client and OpenAPI                                        | Same HTTP contract                                   | Same HTTP contract              |
| Data              | Reviewed PostgreSQL migrations                                            | Same tables and history                              | Same tables and history         |
| Managed access    | Sessions, role grants and admin                                           | `--managed` and separate admin                       | `--managed` and separate admin  |
| Cancellation      | Shipping worker in the test fixture                                       | Rust calculation                                     | Go calculation                  |
| Deployment checks | [Managed startup verification](BACKEND_POSTGRES.md#verify-before-serving) | [History pin and readiness](BACKEND_RUST_ROLLOUT.md) | History pin and readiness below |

The native **API** runs without Node.js. Generation and the separate Next admin still use Node.js. The native hosts bind to loopback and require PostgreSQL. Place an HTTPS proxy on the same host. This test covers the sample declarations, permissions and actions. Port your own hooks, provision external dependencies and check failure behavior before switching. The sample bearer tokens and username-based policy are for testing.

## Build a release candidate

On Linux with Go 1.25 or newer, set `export CGO_ENABLED=0` before following [Generate and build](BACKEND_GO_OPERATIONS.md#generate-and-build) from the repository root. Keep `cli`, `api`, `work` and `bin` in the same shell. Check `go version -m "$bin"` for `CGO_ENABLED=0`. Archive the binary, declarations, binding map, dependency versions and approved migrations together.

Choose the installation to check.

- **API only**. For a fresh exercise, [prepare the database](BACKEND_GO_OPERATIONS.md#prepare-a-disposable-database) once. Set `release_api="$api"` and `target=go`.
- **Managed accounts**. Use the [managed workspace](BACKEND_GO_IDENTITY.md#create-a-fresh-managed-example), including its account and session migrations. Set `release_api="$managed"` and `target=typescript`. This selects the workspace declarations for inspection. The Go executable serves the API.

For an existing installation, use the original approved migrations and a [restored staging database](BACKEND_RUST_ROLLOUT.md#rehearse-recovery-and-switch-back). Keep the backup protected and separate from live writers. Never initialize a new owner during a runtime switch.

## Check the schema and client

Use only the restricted [runtime login](BACKEND_GO_POSTGRES.md#connect-and-size-the-pool) in `DATABASE_URL`. Keep migration credentials out of the API process.

```sh
node "$cli" backend migrate plan "$release_api" --target "$target" --dry-run
node "$cli" backend migrate verify "$release_api" --target "$target"
```

Require `id: null`, empty SQL, no warnings and `verified: true`. A dry run alone cannot detect unapplied migrations. Stop on differences and [review them separately](BACKEND_POSTGRES.md#check-a-target-switch). Skip migration apply during this switch.

Run [public export comparison](BACKEND_PUBLIC_API.md#roll-out-another-backend) with the released `contract.json` as `--previous` and the same workspace declarations. Stop on breaking changes. Check grants and the `/api/tickets/:id` alias separately because the public client uses canonical routes.

The managed TypeScript example includes account tables without public operations. Its generated client contains extra resource metadata compared with the two native examples. The rehearsal compares OpenAPI files across all three, checks matching export revisions for Go and Rust, and sends requests through the **same deployed client** throughout.

Build a fresh history file from the _approved files_, never from the database being checked.

```sh
history="$work/history.json"
node --experimental-strip-types examples/rust-postgres/release/history.ts "$release_api" > "$history" &&
  chmod 0644 "$history"
```

Continue only on success. Go and Rust share [the history format](BACKEND_RUST_ROLLOUT.md#pin-the-expected-history). Set `SRIJIKA_HISTORY_FILE` to the absolute path of a regular file up to 1 MiB. Go rejects a symlink at the final path component. The server loads this optional file once at startup. With the file set, malformed input or a history mismatch must stop startup. Mount it read-only and restart to change the pin.

## Start one instance

Choose a free port. For the bearer example, inject a disposable `SRIJIKA_READER_TOKEN` alongside `DATABASE_URL`. Run in the same shell and use a second terminal for the probe.

```sh
SRIJIKA_HISTORY_FILE="$history" "$bin" --port 3000
```

For managed sessions, append `--managed "$release_api"` and [run the admin separately](BACKEND_GO_IDENTITY.md#prepare-postgresql-and-start-the-servers). Preserve the public origin and cookie settings. Without `--managed` the sample exposes no local account or admin routes.

### API-only container

As an alternative, build the [scratch image](../examples/go-postgres/release/image.ts) from the trusted Linux binary. The builder needs `go`, `readelf` and `/etc/ssl/certs/ca-certificates.crt` on the host. The image uses that trust bundle and runs as UID and GID 65532. The example uses Linux host networking so a local proxy can reach loopback. Ensure the database is reachable over TCP.

```sh
node --experimental-strip-types examples/go-postgres/release/image.ts "$bin" srijika-go-orders:rc
docker run --detach --name srijika-go-orders-rc --network host \
  --read-only --cap-drop ALL --security-opt no-new-privileges \
  --mount "type=bind,src=$history,dst=/history.json,readonly" \
  -e SRIJIKA_HISTORY_FILE=/history.json -e DATABASE_URL -e SRIJIKA_READER_TOKEN \
  srijika-go-orders:rc --port 3000
```

### Check readiness and logs

```sh
curl --fail --silent --show-error --include http://127.0.0.1:3000/readyz
```

Expect 200 and `{"ready":true}`. On 503 with `{"ready":false}`, keep traffic on the previous backend. Check connectivity, role privileges and the approved history. A three-second timeout or two probes already in progress also causes 503. Without the pin, the probe checks only for a readable, nonempty migration table. Run schema verification separately.

Match the UUID in the server-generated `x-request-id` response header to `request_id`, `status` and `duration_ms` in the JSON event on stderr. Keep URLs, request bodies, tokens and cookies out of proxy logs. Never capture direct-mode request or response streams as logs.

## Switch and roll back

1. Before switching, record migration checksums, table counts and known order values. Check a denied write and an allowed detail read. For managed access, also verify the owner and list-only staff sessions. Keep the same client and cookies for each backend.
2. In staging, try a candidate with a deliberately mismatched copy of the pin. Require startup to fail and confirm the previous backend still answers. Start the approved build, check readiness and repeat the same requests. Shift a small share of traffic first. Compare data, denials, errors and latency.
3. To reverse the switch, check the old backend against the current database. Route new traffic back and send SIGTERM to Go. For Docker use `docker stop --time 15 srijika-go-orders-rc`. The Go host allows seven seconds for active requests to finish. Wait for a clean exit.
4. Read any interrupted order before retrying. For the sample 100-gram cancellation, expect `status=cancelled`, `cancel_count=1` and `shipping_cents=110` after a retry through another backend. Other actions need their own retry safeguards. Reconcile any new writes and confirm sessions, role grants, audit records and migration history.

Keep the current database during a runtime rollback. Replacing it with an old dump can lose new writes and revive revoked sessions. For data damage, [restore separately and reconcile](BACKEND_POSTGRES.md#recover-or-roll-back).

## Repeat the checks

Use a non-root Linux account with the repository dependencies, Go, the pinned Rust toolchain, OpenSSL development headers, a C compiler, PostgreSQL server and backup tools, Docker and Playwright Chromium. Run on disposable data from the repository root with the Go binary built above.

```sh
export SRIJIKA_TEST_GO=1 SRIJIKA_TEST_RUST=1 SRIJIKA_TEST_DOCKER=1
export SRIJIKA_TEST_POSTGRES_BIN="$(pg_config --bindir)"
export CARGO_TARGET_DIR="$(mktemp -d)"
pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts \
  --maxWorkers=1 test/backend-go-readiness.test.ts test/backend-go-rollout.test.ts
node --experimental-strip-types tests/e2e/rust-owner.ts "$bin" --go
```

Require all cases to run. The [readiness tests](../packages/developer-engine/test/backend-go-readiness.test.ts) check startup, probe failures, logs and the standalone image. The [rollout test](../packages/developer-engine/test/backend-go-rollout.test.ts) moves a fresh installation from Go to Rust to Hono. On a populated restore, it checks Hono and Rust, rejects a bad Go release, drains an active cancellation on the approved Go build and retries through Rust and Hono. Expect the order change exactly once and no change to the source database. The [browser check](BACKEND_GO_PERMISSIONS.md#verify-both-transports) verifies owner setup, role changes and restricted views in the separate admin.
