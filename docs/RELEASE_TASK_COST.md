# Compare task cost and correctness across releases

The offline workload runs built CLI and MCP binaries against the same public,
synthetic projects. It verifies the results before comparing response size and
latency. Use it alongside the [packaged inspection walkthrough](INSPECTION.md).

## Build and run

Prepare two trusted checkouts with Node.js 22.23.4 and pnpm 11.18.0. From each
checkout, install its frozen dependencies and build the CLI and MCP server.
The build may update that checkout's bundled plugin. The workload uses the
npm entry points in `packages/{cli,mcp-server}/dist/cli.mjs`.

```sh
pnpm install --frozen-lockfile
pnpm cli:build
pnpm --filter @srijika/mcp-server build
```

From a checkout containing this guide, point the workload at both builds. Use
the source revision of each build. The two collections run sequentially so
they do not compete for resources.

```sh
harness=packages/mcp-server/benchmarks/task-cost/run.ts

node --experimental-strip-types "$harness" collect \
  --role baseline --revision "$(git -C "$baseline" rev-parse HEAD)" \
  --cli "$baseline/packages/cli/dist/cli.mjs" \
  --mcp "$baseline/packages/mcp-server/dist/cli.mjs" > baseline.json

node --experimental-strip-types "$harness" collect \
  --role candidate --revision "$(git -C "$candidate" rev-parse HEAD)" \
  --cli "$candidate/packages/cli/dist/cli.mjs" \
  --mcp "$candidate/packages/mcp-server/dist/cli.mjs" > candidate.json

node --experimental-strip-types "$harness" compare baseline.json candidate.json > comparison.json
```

Set `baseline` and `candidate` to absolute checkout directories before running
the commands. Both collections create private temporary fixtures and remove
them on completion. Once built, the binaries need no registry, live database,
desktop application or model connection. The request test starts a local HTTP
server on an ephemeral loopback port.

## Fixture and evidence contract

Version 1 is defined by the harness and the SHA-256 digest of the sorted
project-relative fixture names and their contents. Both sizes contain the same
standalone SQLite-marked API and two Vite app roots. The small fixture has
4 resources. The large fixture has 64 and a nested archive tree. Each has
three executable Node test files.

| Task                                           | Evidence checked                                                                                                                                                                                                                                                                                                                         |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backend check on valid and broken declarations | Resource count, exact diagnostic totals and source location, plus exit codes. The baseline uses full JSON. The candidate uses `--json --summary`.                                                                                                                                                                                        |
| Routine React verification                     | The saved expression is valid for ownership and produces `SRIJIKA2003` in the combined visual check. A separate ownership violation produces `SRIJIKA4101`. The baseline loads `code` for its combined check. The candidate uses the focused check directly, then loads `code` to confirm schema growth and strict diagnostics.          |
| Task brief and disk-cached context             | The owner is `src/features/menu`, the target is `menu/field/price_minor`, and the pricing implementation, API contract and applicable tests remain reachable. The brief follows every page and checks the same revision.                                                                                                                 |
| Affected tests and full suite                  | The graph retains the field ownership, test import and Fetch call edges with saved source locations. The baseline reports the dynamic-port warning and runs all three files. The candidate links the Fetch to the menu contract and runs the pricing and request tests. An independent full run executes all three files on both builds. |
| Mixed discovery and setup                      | CLI and MCP agree on all three roots before setup. The two CLI context routes and the direct MCP route resolve the same field. A supported setup retains those routes. A refusal must preserve all source contents, write no files and keep all three roots reachable.                                                                   |

The comparison rejects a missing task, missing samples, skipped tests,
missing graph evidence and any mismatch in the fixture or environment records.
The baseline permits the observed prior workspace behavior and the safe
full-suite fallback. The candidate requires the loopback edge, full test
coverage and reachable API paths. A reduced payload never excuses a missing
check.

## Interpret the metrics

- `cold` is the first sample for a task in that fixture. For the CLI this
  starts a fresh process. For MCP this is the first timed request after
  initialization and any workflow-required tool load. Schema bytes are recorded
  separately from call latency. OS file caches are left alone.
- Five repeats follow each first sample. CLI repeats start fresh processes
  and the disk-context task reuses its populated graph cache. MCP repeats use
  the same connection. The repeat p95 is the nearest-rank 95th percentile,
  which is the maximum of five samples. Run again on a quiet machine to
  check a noisy result.
- CLI bytes are actual UTF-8 stdout bytes after removing the final newline,
  including the full report's formatting. MCP bytes are UTF-8 bytes of
  serialized tool responses summed across all pages. Schema bytes serialize
  the actual tool definition array before and after loading the code tools.
  The counts exclude JSON-RPC framing, initialization and conversation history.
- Estimated tokens round UTF-8 bytes divided by three up. The repeat summary
  reports the estimate for the largest repeated response. Disk bytes are
  logical file lengths. The report shows source size before reads, after
  reads and after setup, plus the isolated cache and state sizes after reads.
- The environment record pins the exact Node and client SDK versions, OS
  kernel, architecture, CPU model and logical count, temporary root byte
  length, sample count, locale and timezone. Exact CLI and MCP version
  strings, source revisions and entry-point digests identify the builds.
  Run both builds on the same filesystem and keep host load comparable.
- Size reduction and warm latency targets are hypotheses. Compare required
  evidence, bytes and observed timing distributions before drawing conclusions.

## Recorded comparison

Baseline `8e52396` and candidate `64faaee` were run sequentially on Node.js
22.23.4 with SDK 1.32.2, Linux 6.18.33.2 under WSL2 and a Ryzen 7 8700G
with 16 logical CPUs. Both builds reported CLI 0.16.0 and advertised MCP
server version 0.3.1. The small fixture contained 25 files
(`765dd6683576…`) and the large fixture contained 145 files
(`f16b09436666…`). Client usage and billing were unknown.

In each cell the baseline precedes the candidate.

| Fixture | Task                   |    Cold bytes | Cold estimated tokens |       Cold ms | Repeat median ms | Repeat p95 ms |
| ------- | ---------------------- | ------------: | --------------------: | ------------: | ---------------: | ------------: |
| Small   | Clean backend check    |   4,664 / 144 |            1,555 / 48 | 413.9 / 421.9 |    405.4 / 407.0 | 440.4 / 423.2 |
| Small   | Broken backend check   |     257 / 295 |               86 / 99 | 443.4 / 405.6 |    435.8 / 418.2 | 504.0 / 435.6 |
| Small   | Routine React check    |     706 / 383 |             236 / 128 |   46.9 / 41.3 |      18.2 / 17.4 |   22.1 / 22.8 |
| Small   | Task brief, both pages | 2,519 / 2,444 |             840 / 815 | 113.5 / 101.9 |      62.7 / 55.5 |   65.2 / 61.2 |
| Small   | Disk-cached context    | 1,494 / 1,495 |             498 / 499 | 447.2 / 497.2 |    442.5 / 429.9 | 453.7 / 480.5 |
| Small   | Workspace discovery    |     412 / 412 |             138 / 138 | 400.9 / 381.9 |    383.5 / 385.7 | 401.3 / 393.9 |
| Small   | Affected-test plan     |     538 / 443 |             180 / 148 | 441.1 / 411.9 |    443.3 / 424.0 | 472.3 / 446.5 |
| Small   | Planned test execution |     412 / 317 |             138 / 106 | 113.9 / 111.1 |    112.8 / 110.3 | 125.5 / 113.2 |
| Small   | Full test execution    |     412 / 412 |             138 / 138 | 113.9 / 113.7 |    113.5 / 117.2 | 127.9 / 119.2 |
| Large   | Clean backend check    |  73,748 / 145 |           24,583 / 49 | 614.2 / 525.0 |    554.2 / 554.4 | 563.1 / 563.2 |
| Large   | Broken backend check   |     257 / 295 |               86 / 99 | 557.9 / 540.8 |    550.9 / 559.3 | 568.2 / 563.8 |
| Large   | Routine React check    |     708 / 383 |             236 / 128 |   45.9 / 41.9 |      17.2 / 18.1 |   20.3 / 19.5 |
| Large   | Task brief, both pages | 2,519 / 2,444 |             840 / 815 | 436.9 / 431.2 |    331.6 / 322.6 | 343.5 / 333.6 |
| Large   | Disk-cached context    | 1,494 / 1,495 |             498 / 499 | 596.3 / 681.4 |    620.7 / 622.8 | 631.5 / 628.5 |
| Large   | Workspace discovery    |     412 / 412 |             138 / 138 | 563.6 / 542.2 |    548.0 / 535.9 | 549.7 / 546.2 |
| Large   | Affected-test plan     |     538 / 443 |             180 / 148 | 606.2 / 617.6 |    645.1 / 634.2 | 799.6 / 636.7 |
| Large   | Planned test execution |     414 / 318 |             138 / 106 | 164.2 / 108.0 |    144.5 / 109.3 | 157.6 / 117.7 |
| Large   | Full test execution    |     414 / 413 |             138 / 138 | 142.2 / 115.0 |    119.5 / 116.7 | 146.5 / 118.2 |

The discovery sessions exposed four schemas at startup, totaling 18,033
bytes on the baseline and 18,112 on the candidate. Loading the code group
exposed nine schemas, totaling 20,855 and 21,024 bytes respectively.
The candidate completed the focused React check using the initial four.

The backend summary reduced the large clean report from 73,748 to 145
bytes. A single failed declaration was slightly larger in summary mode
because the envelope carries the status, count and continuation command.
The task brief kept the same owner and contract, added the loopback test
and still required two pages. The candidate plan ran two files. The baseline
fallback ran three. Both full suites passed all three tests.

Workspace initialization on the baseline wrote three files (1,411 bytes)
and reduced discovery from three roots to two. The candidate refused setup
with actionable guidance and preserved all three roots and all three API
lookup routes. Both kept the original source hashes. The disk graph cache
grew by 3,751 bytes on the small fixture and 47,251 bytes on the large
fixture for both builds. State storage stayed empty.

The large fixture’s repeat median for the task brief stayed above 300 ms.
The small brief and both React checks stayed below 100 ms. The CLI
context samples include process startup and were slower. These results
vary by task, so a response-size or latency target needs its own evidence.

## Contribute an anonymized run

Share the comparison as a file or a short table with both source revisions,
fixture revisions, Node version and the observed differences. The reports
store counts, relative fixture identifiers and environment metadata. They omit
raw tool responses, stdout, absolute paths, source excerpts and prompts.
Review the machine metadata before posting and share only what you want
associated with the run. Keep raw client logs private.

Real usage is optional. Supply `--usage usage.json` to the appropriate
collection only when your client measured the corresponding workload. Keys
are fixture size and task name. This sample supplies measured brief usage.

```json
{
  "small": {
    "taskBrief": {
      "inputTokens": 500,
      "outputTokens": 60,
      "cachedInputTokens": null
    }
  }
}
```

Omitted tasks and unknown counters stay `null`. The harness never estimates
actual usage or billing from response bytes. If you have a measured figure,
include the provider's accounting boundary in your write-up.

Run the comparison regression tests with
`pnpm --filter @srijika/mcp-server test`.
