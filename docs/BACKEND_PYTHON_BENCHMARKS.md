# Compare Python hosts and workers

Use the HTTP measurements to choose a server for a browser or mobile client. Use direct dispatch to estimate the cost of calling the same service inside Python. A worker has a separate queue and failure budget. Measure that path before moving work out of the request.

## Reproduce the run

Start at the repository root with the source checkout. Use a regular user on Linux, a quiet machine with at least two allowed logical CPUs, local temporary storage, loopback, `/proc`, `/usr/bin/taskset`, `/usr/bin/getconf` and PostgreSQL server tools including `initdb` and `pg_ctl`. The recorded run used CPython 3.14.4, Node 22.23.4, pnpm 11.18.0 and PostgreSQL 18.6.

```sh
pnpm install --frozen-lockfile
work=$(mktemp -d)
python3 -m venv "$work/env"
export SRIJIKA_TEST_PYTHON="$work/env/bin/python"
"$SRIJIKA_TEST_PYTHON" -m pip install 'psycopg[binary]==3.3.10' \
  'psycopg-pool==3.3.4' 'uvicorn==0.58.0' 'h11==0.16.0'
export SRIJIKA_TEST_POSTGRES_BIN="$(pg_config --bindir)"
SRIJIKA_BENCH_SMOKE=1 pnpm benchmark:python
pnpm benchmark:python
```

The short run checks setup at one and four lanes. Only the second command runs the full comparison. The harness generates fresh services and credentials, provisions a disposable database and prints a new `test-results/python-benchmark-*` directory. It needs no existing account or application database. Save all four files together.

- `metadata.json` records the platform, run plan, startup and first call for each new process.
- `first.csv` and `warm.csv` summarize the initial and warmed batches. Check `valid`, errors and skipped operations before comparing rates.
- `trials.jsonl` contains the raw latency samples in nanoseconds, elapsed times, CPU, peak resident memory and database observations.

Replay the published summaries and test the actual direct and worker protocols with the same Python setting.

```sh
pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts \
  test/backend-python-benchmarks.test.ts test/backend-benchmarks.test.ts
```

## What each profile measures

The [benchmark scripts](https://github.com/bestmaa/srijika-studio/tree/main/examples/backend-bench/python) run one Python process at a time on the same two logical CPUs. The load driver and PostgreSQL share the machine outside that affinity limit. There are three repetitions at 1, 4 and 16 concurrent lanes. Each API leads once. Both HTTP hosts admit at most 32 simultaneous dispatches. Every profile, lane count and repeat starts a fresh process. The first batch follows a single probe. A further 32 cycles or jobs precede the warm batch. Operating system and database caches can persist across process restarts.

The API profiles use the [authenticated Items workload](BACKEND_BENCHMARKS.md) with the same eight-connection pool and database role limit. A reader fetches records and an editor creates, updates and deletes them. Each batch runs 256 cycles for 1,024 calls. The harness resets tables before each process. Before timing it checks the empty page, denies anonymous, invalid and read-only writes, verifies full cycles and checks worker outputs. It continues checking identities, fields, status codes and results during measurement.

| Profile   | Timed work                                                                                                                                                                                                 |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Direct    | Python threads call `Service.dispatch` with typed requests. Per-call latency covers dispatch. Batch throughput includes response validation. No HTTP connection or body serialization occurs.              |
| ASGI      | Node fetches over loopback from Uvicorn with asyncio and h11. Connections can be reused.                                                                                                                   |
| WSGI      | The same driver calls the threaded standard-library `wsgiref` test server. It opens a connection per request. Use your deployment server for capacity planning.                                            |
| Sales     | Each of 1,024 jobs goes through an in-memory TypeScript queue, claim, JSON message to a resident Python sales worker, checked total and acknowledgement.                                                   |
| Transform | The driver requests 256 transformations from a resident Python worker. Each parses a preloaded 4,096-row order document, computes subtotals and rounded tax, serializes it and returns a checked checksum. |

HTTP latency ends when the response body has arrived. Throughput includes validation. Both worker profiles use one outstanding message at a time over standard input and output. Latency includes waiting behind other callers. The sales rate includes queue operations. It excludes queue opening and closing. Both workers run without database access. A durable queue, remote transport or additional processes can change the result.

## Recorded results

The [published run](https://github.com/bestmaa/srijika-studio/tree/main/examples/backend-bench/python/results) used a Ryzen 7 8700G under WSL2, logical CPUs 14 and 15, with PostgreSQL synchronous commits and fsync enabled. All 90 batches were valid with 78,336 completed operations, no errors and no skipped work.

Startup is elapsed time to readiness. The first operation is an authenticated empty list or one worker request. These columns are medians across nine fresh processes per profile. Batch columns show the median of three rates at 16 lanes. Rates count API calls, jobs or documents per second within their own profile.

| Profile        | Startup ms | First operation ms | First rate/s | Warm rate/s |
| -------------- | ---------: | -----------------: | -----------: | ----------: |
| Direct         |     206.20 |               0.98 |        1,521 |       1,622 |
| ASGI           |     273.28 |               3.55 |          980 |       1,013 |
| WSGI           |     222.02 |               2.66 |          812 |         852 |
| Sales jobs     |      62.06 |               0.68 |        4,162 |       3,997 |
| JSON documents |      17.37 |               5.35 |          208 |         206 |

Warm rates at one and four lanes show how throughput changed. The remaining columns are medians of the three 16-lane warm results. Latencies use nearest ranks within each run. CPU covers the Python process across all threads, with one busy logical CPU at 100%. Peak RSS is sampled. Both cover the entire measurement window, including worker communication and report handling.

| Profile        | 1 lane/s | 4 lanes/s | p50 ms | p95 ms | p99 ms |  CPU % | Peak MiB |
| -------------- | -------: | --------: | -----: | -----: | -----: | -----: | -------: |
| Direct         |      362 |     1,055 |   8.65 |  15.36 |  21.36 | 105.83 |    48.04 |
| ASGI           |      289 |       852 |  15.50 |  20.18 |  22.93 | 118.74 |    54.90 |
| WSGI           |      272 |       628 |  16.63 |  27.40 |  59.63 | 121.77 |    49.75 |
| Sales jobs     |    3,063 |     4,054 |   3.57 |   4.89 |  18.39 |  15.08 |    25.25 |
| JSON documents |      210 |       215 |  76.54 |  84.53 |  87.94 |  97.27 |    12.23 |

## Choose the next experiment

- For network clients, ASGI had lower tail latency at 16 lanes here. WSGI p95 varied from 21.83 to 34.06 ms. Connection reuse and server threading affect this comparison. Rerun with your intended server before choosing a protocol.
- Every API batch raised `check-db`. The observer saw I/O and lightweight lock waits. Direct and WSGI reached eight connections at 16 lanes. Inspect storage and transaction contention before increasing pool sizes. The roughly 10 ms snapshots estimate active database wait in connection-milliseconds and miss application pool waits.
- Each warm sales and transform trial at 16 lanes raised `saturation`. Throughput grew by at most 5% from four lanes while p95 increased over 20%. The transform worker used nearly one CPU. Additional callers mostly waited. Test separate processes for CPU-heavy work. The sales worker used only 15% of one CPU at 16 lanes. Measure queue and transport costs independently before adding workers.

Discard an invalid series and repeat after resolving missing samples, failed responses, pool violations or incomplete work. See [metric definitions and flags](BACKEND_BENCHMARKS.md#read-the-measurements) for details.
