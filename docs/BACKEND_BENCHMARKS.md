# Compare TypeScript, Rust and Go backends

Pick the path that matters for your application. For a cashier looking up an order, start with the authenticated API and its p95 latency. For a worker converting large batches, compare the JSON task. Keep separate budgets for startup, RAM and failures.

The [Python host and worker benchmark](BACKEND_PYTHON_BENCHMARKS.md) uses the same authenticated Items cycle. It separates direct dispatch, ASGI, WSGI and background work.

## Reproduce the comparison

Use a quiet Linux machine with two or more allowed logical CPUs, local temporary storage, loopback networking, `/proc`, `/usr/bin/taskset` and `/usr/bin/getconf`. Run as a regular user so `initdb` can create a temporary PostgreSQL cluster. Use the Node, pnpm, Rust, Go and PostgreSQL server tools below, with dependencies available from their registries or local caches.

```sh
pnpm install --frozen-lockfile
export SRIJIKA_TEST_POSTGRES_BIN="$(pg_config --bindir)"
pnpm benchmark:backends
```

Run from the repository root. If you have several PostgreSQL installations, set `SRIJIKA_TEST_POSTGRES_BIN` directly to the directory containing `initdb` and `pg_ctl`. No application database URL, account or previously running service is required. Keep other builds and load tests off this machine. Fresh compiles take longer than repeat runs.

The command prints a new `test-results/backend-benchmark-*` directory. Open `summary.csv` and check `valid` before comparing anything. Keep `metadata.json` with the results. It includes the CPU set, toolchains, build flags, server settings, run order and cold timings. Each line of `trials.jsonl` contains one warm measurement, individual latencies in nanoseconds and the process and database samples summarized for that interval.

## How the comparison works

The harness runs the TypeScript Hono service, Rust Axum and Go net/http Orders examples one at a time. It compares serialized resource contracts and applies a single migration to a disposable PostgreSQL instance. All three use the same Items table and reader and editor permissions. The benchmark caps each pool at eight and independently limits the database role to eight connections. The TypeScript build sets this cap in a temporary source copy. The normal runtime keeps its existing defaults.

Before recording results, all three services must return the same expected empty page, deny unauthenticated, unknown and read-only writes, and return matching CRUD responses, including the generated ID and nullable fields. Workers must match the independent expected outputs at every concurrency. A mismatch here aborts the run. During measurement the harness continues checking every response.

Each service and worker runs on the same last two allowed logical CPUs. Go and Tokio use two execution threads for application work. Node uses a single event loop. PostgreSQL, the load driver and the shared quote service run on the same machine outside that process budget. They can compete for CPU. There are three repetitions, rotating which target goes first. Each runs at 1, 4 and 16 concurrent operations.

- **Cold process** records time from spawn through readiness and separately the first authorized list request, in milliseconds. Compilation, migrations and test provisioning are outside this interval. The operating system and database caches can already be warm.
- **Authenticated HTTP** begins each repetition with empty tables. Each load level gets 32 warmup cycles followed by 256 measured cycles, each creating an item, reading it as a reader, changing its stock and deleting it. Each lane starts the next request immediately after validating the previous one. Latency spans fetch through body consumption. Throughput includes client validation and counts 1,024 requests per row. The workload uses fixture bearer credentials and loopback HTTP. It does not time password hashing or an external identity service.
- **Isolated workers** use a separate process without PostgreSQL. At each level, 32 warmup operations precede batches of 256. One batch transforms 4,096-row JSON documents, two batches call the same loopback shipping service over fresh HTTP connections and sixteen batches enqueue, claim, process and acknowledge jobs. Each submitted wave waits for every task to finish. Latency includes waiting from wave release. Throughput uses the sum of batch durations, excluding initialization and report transfer. The worker process stays alive across these tasks, so memory can include allocations from earlier cases.
- **Queue storage** differs. TypeScript uses SQLite in memory. The native examples use their in-process queues. The job scheduling clock is fixed for immediate delivery while elapsed time uses monotonic clocks. These rates describe specific providers. Measure a durable queue separately before making a production decision.

The [workload definitions and worker protocol](https://github.com/bestmaa/srijika-studio/tree/main/examples/backend-bench) include the input formula, expected values and gateway limits.

## Read the measurements

Throughput is operations per second. Latency columns use nearest-rank median, p95 and p99 in milliseconds. CPU is process time across threads divided by wall time. One fully occupied logical CPU is 100%. Tick rounding can push this estimate above 200% in short windows, even on two logical CPUs. Peak RSS is sampled resident memory in MiB. Sampling covers the whole phase, including queue creation, shutdown and worker communication. Avoid inferring CPU cost per operation from the isolated rates. It excludes the driver, database and quote service. Short peaks can fall between samples.

The observer samples `pg_stat_activity` about every 10 ms for active application connections in this database. It excludes client waits. Each observed waiter contributes its estimated interval in connection-milliseconds. Two simultaneous waits of 50 ms contribute about 100 ms. This estimate can exceed wall time and miss brief waits. It does not measure application time waiting to borrow a connection. Blank database values mean no database participated.

| Flag or field          | How to act                                                                                                                                                                                              |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `valid=false`          | Discard the comparison. Investigate missing telemetry, invalid timing, failed responses, incomplete work or pool limits. The command exits unsuccessfully. Correct the cause and rerun the full matrix. |
| `errors` and `skipped` | The error percentage uses attempted work. A failed HTTP lane stops. Unsent requests are counted separately.                                                                                             |
| `saturation`           | Throughput grew by at most 5% while p95 increased by more than 20% against the preceding valid level in this repetition. Inspect CPU, the driver and external waits.                                    |
| `full-pool`            | All eight connections were observed. Check whether they were actually busy before increasing the limit.                                                                                                 |
| `check-db`             | Sampled waits total at least 20% of phase time, or peak active connections reached eight and a wait was observed. Inspect `waitByTypeMs` and database storage. This is a diagnostic hint.               |
| `provider-specific`    | Compare the job implementation and its persistence guarantees along with speed.                                                                                                                         |

## Example on a development machine

[Recorded timings, settings and CSV](https://github.com/bestmaa/srijika-studio/tree/main/examples/backend-bench/results) come from one shared WSL2 machine with a Ryzen 7 8700G, logical CPUs 14 and 15, PostgreSQL 18.6, synchronous commits and fsync enabled. The run used Node 22.23.4, pnpm 11.18.0, Hono 4.13.16, pg 8.20.0, Rust 1.97.1, Axum 0.8.9, Tokio 1.54.2, Go 1.26.8 and pgx 5.13.0. The repository lockfiles pin the remaining dependencies. There were 108 valid warm trials and no errors or skipped work.

Each cell below is the median of three per-run values. Warm rates use concurrency 16. Cold times come from separate fresh service launches.

| Metric              | TypeScript |   Rust |     Go |
| ------------------- | ---------: | -----: | -----: |
| Ready in ms         |     340.30 |  20.06 |  14.60 |
| First list in ms    |      13.26 |   1.88 |   2.10 |
| HTTP requests/s     |      1,577 |  2,351 |  2,346 |
| HTTP p95 in ms      |      14.75 |   9.65 |   9.54 |
| HTTP p99 in ms      |      18.40 |  11.51 |  11.07 |
| API peak RSS in MiB |     195.00 |  14.24 |  16.34 |
| JSON documents/s    |      1,523 |  8,840 |  1,807 |
| Shipping calls/s    |      3,115 | 10,212 | 10,633 |
| Local jobs/s        |     10,057 | 17,318 | 54,716 |

At concurrency one, median HTTP rates ranged from 275 to 290 requests/s. All three showed database wait flags. At concurrency 16 both native services had similar HTTP rates and every service reached the pool limit. Check storage and actual query patterns first for a database-heavy project. For the large JSON task Rust made better use of the two CPUs on this machine. For a small service with a comfortable latency budget, keeping Hono may save more development time than a runtime change. Repeat with your data, deployment limits and failure scenarios before selecting a target.
