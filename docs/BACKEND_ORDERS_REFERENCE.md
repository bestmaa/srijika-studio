# Verify the Orders service

For a browser-free check against the default API or another backend, run the [Orders HTTP compatibility suite](BACKEND_ORDERS_COMPATIBILITY.md).

The [reference sources](../tests/fixtures/backend/orders) add a handwritten cancellation operation and a compiled shipping worker to a generated workspace. The [end-to-end test](../packages/developer-engine/test/backend-reference.test.ts) runs against its own PostgreSQL cluster, exports a client into a separate directory, builds two Next.js applications, and exercises the admin with Chromium.

## Reproduce on Linux

Use a non-root account with PostgreSQL server binaries, a C compiler, the repository's Node.js and pnpm dependencies, and the Playwright Chromium browser. From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm cli:build
pnpm exec playwright install chromium
export SRIJIKA_TEST_POSTGRES_BIN="$(pg_config --bindir)"
SRIJIKA_RUN_BACKEND_REFERENCE=1 pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts test/backend-reference.test.ts test/local-database.test.ts test/backend-migrations.test.ts
```

The test creates a disposable cluster in a temporary directory and listens on a private Unix socket. It supplies the connection URLs and stops the services on completion. The local database suite separately exercises a real PGlite-to-PostgreSQL transfer.

The reference adds a tracking field, inspects and applies the second migration, rebuilds the exported client and verifies that the handwritten cancellation file retains its contents. It compares a refreshed graph with a full rebuild and traces the status field to the cancellation test, admin and seller app. The external client sends two concurrent cancellation requests against one record. Both observe the same final state and the database records one cancellation. A worker failure returns 502 and rolls back the operation. A reader can view the result while write access remains restricted. Disabled admin and independent dashboard deployment are also exercised.

## Example measurements

One local run used Node.js 22.22.1, PostgreSQL 18.6, x64 WSL2 Linux, an AMD Ryzen 7 8700G and a loopback HTTP connection. The dataset contained 40 orders. The read sample measured one authenticated client reading one record sequentially after five warm-up requests.

| Measurement                                                     |      Result |
| --------------------------------------------------------------- | ----------: |
| Create the service workspace, excluding dependency installation |     47.5 ms |
| Export the changed API contract                                 |     17.3 ms |
| Refresh the cached impact index, including source discovery     |    117.8 ms |
| Serialize the complete status-field impact response             | 8,843 bytes |
| HTTP read latency, 25 samples, median                           |     1.04 ms |
| HTTP read latency, 25 samples, 95th percentile                  |     1.38 ms |

These measurements describe this local workload. Each run emits its machine, software versions, timings and response size as JSON. Use matching datasets, concurrency and deployment conditions when comparing runs.
