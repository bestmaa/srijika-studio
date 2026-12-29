# Measure repeated project reads

Run from the repository root with the workspace dependencies installed. Build
the CLI from the same checkout as the engine. The benchmark starts and stops
its own local inspection service and removes its temporary project on exit.

```sh
pnpm --filter @srijika/cli build
pnpm exec tsx scripts/bench-live.mts
```

The default run measures five samples for each repeated operation and prints
JSON. Choose 3–25 samples with `--samples`. To set a local performance gate,
add `--max-live-ms 200` with a limit appropriate to your machine. This
checks the unrounded median for the full SDK live read only. Correctness
checks run regardless of the timing option.

## What the script checks

The fixture contains 128 TypeScript files in a marked React project. It
requests compact v2 context for `file:src/price.ts`. Each clean reference uses
a new CLI process with `--cache off`. The benchmark compares the full JSON
answer, including its revision and item order, with the in-process engine,
a live CLI client, the SDK and a group of four concurrent SDK clients.

An acknowledgement of the exact page must return the unchanged receipt.
The script then redirects the price export from tax to fee on disk and
reuses the old acknowledgement. The next reply must contain a new revision
and changed rows matching another clean read. The direct engine must
rebuild price, order and the order test while reusing 125 unrelated entries.
See [incremental graph counters](INCREMENTAL-GRAPH.md).

SDK measurements require an active service. After stopping it, the script
checks that a required read fails and that the default local fallback still
matches the clean answer.

## Example measurements

One Linux run on Node.js 24.19.0 gave the following times in milliseconds.
The repeated column reports five-sample medians. First reads and edits are
individual observations. The first SDK read starts after service readiness.

| Read                                     |  First | Repeated | After edit |
| ---------------------------------------- | -----: | -------: | ---------: |
| New CLI process with cache off           | 673.06 |   708.75 |     559.22 |
| Direct engine in the benchmark process   | 216.78 |   107.57 |      97.29 |
| New CLI client using the running service |      — |   161.83 |          — |
| SDK client using the running service     | 132.14 |   112.87 |     103.56 |
| SDK with an unchanged acknowledgement    |      — |   134.57 |          — |
| Four simultaneous SDK reads, whole group |      — |   223.07 |          — |

Starting the service through readiness took 653.42 ms. Including its first
SDK request, the cost was 785.57 ms. A local fallback after stopping took
118.47 ms. The direct engine already had its modules loaded. Both CLI rows
include process startup. The four-client time measures completion of the
whole group and makes no assumption about how many scans were shared.

Full and edited replies each used 437 bytes. The unchanged receipt used
97 bytes. The script counts UTF-8 bytes of serialized JSON, excluding framing
and terminal newlines. Dividing by three and rounding up gives estimated
context sizes of 146 and 33 tokens respectively. Provider token usage and
billing are outside this measurement.

## Troubleshooting

A stale CLI build, unavailable local sockets or a busy machine can affect the
run. Both live clients require an active service. Rebuild the CLI first. Retry
without a timing threshold to separate correctness checks from local load.
If a live read fails, a standalone `srijika context <selector> --compact-v2
--cache off --project <root>` gives an independent saved-file answer.
