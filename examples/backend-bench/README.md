# Isolated backend workloads

Run `pnpm benchmark:backends` from the repository root. The [benchmark guide](../../docs/BACKEND_BENCHMARKS.md) covers prerequisites, collecting the results and interpreting the separate PostgreSQL run. This directory contains the [Node](worker.ts), [Rust](src/main.rs) and [Go](cmd/main.go) workers for comparing CPU, queue and gateway work without PostgreSQL.

## What one sample does

| Workload  | Input and work                                                                                                                                                                                                                 | Expected result                                                                                                        |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| `json`    | Parse the same 55,940 UTF-8 bytes containing 4,096 `[id, units, unitCents]` rows. For each row, multiply units by price, then compute 7% tax rounded half up. Serialize `[id, subtotalCents, taxCents]` in the original order. | The 66,207 output bytes give checksum `2276800072`. Start at zero and fold each byte as `(hash * 31 + byte) mod 2^32`. |
| `queue`   | Enqueue a unique order job with payload `[125, 2]`, claim a job, multiply cents by quantity and acknowledge the lease.                                                                                                         | `250` after acknowledgement.                                                                                           |
| `gateway` | Call `orders.quote` through each runtime's Srijika HTTP gateway with `grams = 100 + (i mod 250)` for zero-based sample index `i`.                                                                                              | `100 + floor(grams / 10)` cents in a versioned reply with the matching request ID.                                     |

The queue starts empty for each batch. TypeScript uses SQLite in memory. Rust and Go use their memory stores. This comparison includes each provider's retention and synchronization costs. The stores retain completed IDs throughout the batch. Keep batch size fixed across runs. Jobs use three attempts, a 30-second lease and a 60-second deadline. Only the scheduling clock is fixed at 1700000000000 Unix milliseconds, so every job is due. Actual elapsed time uses each process's monotonic clock. The workload covers successful delivery, with no retry or durability measurement.

The [loopback quote service](../../packages/developer-engine/test/benchmarks/isolated-quote.ts) runs in the driver process. It closes every HTTP connection. The [same contract](srijika.gateways.json) allows 16 concurrent calls with a three-second timeout. Service work contributes to round-trip latency. Worker CPU and memory exclude the driver.

## Worker protocol

The [driver](../../packages/developer-engine/test/benchmarks/isolated.ts) builds the workers in temporary storage. Each process reads the shared order data once, prepares its gateway and prints `{"ready":true}`. The driver warms a process before measurement and sends one JSON object per line on standard input.

```json
{ "kind": "queue", "concurrency": 4, "count": 256 }
```

Concurrency ranges from 1 to 16. The maximum count is 1,024 for `queue` and 10,000 otherwise. The driver submits one batch at a time. Each worker releases a wave of up to `concurrency` tasks and waits for all of them to finish before releasing another. A sample starts at wave release and ends when that task finishes, including any waiting within the wave. Node uses its event loop, Go uses goroutines and Rust uses Tokio tasks.

The reply carries `elapsedNs` for the batch, `samplesNs` and `results` in submission order, and `errors`. A failed task returns `-1`. The driver checks every result against the expected value. Batch timing excludes setup, teardown and transport of the command and report. Closing standard input stops the worker.
