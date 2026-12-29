# Measure a slow page and enforce a regression budget

Install `@srijika/cli@0.31.1` and run `srijika --help` to check for the performance commands. For a project-local installation, use `npx srijika` in place of `srijika`. In a source checkout, run `pnpm cli:build` and substitute `node packages/cli/dist/cli.mjs` for `srijika`. Existing projects can adopt the checks without changing their framework, service, schema or generated files.

## Start with a local read

Start a development service with a harmless GET route. The following example assumes a server on port 3000. Replace the port and path to match your application.

```sh
srijika performance trace --url http://127.0.0.1:3000/healthz --operation service.health --runs 31 > srijika.trace.json
srijika performance inspect
srijika performance benchmark --url http://127.0.0.1:3000/healthz --operation service.health --runs 31 --baseline srijika.trace.json
srijika performance fix --preview --json
```

The first sample in a capture is marked cold. Subsequent samples are warm. A cold sample here means the first request from this process. To measure service startup separately, restart a disposable service under your control. Each run measures the complete response body and records decoded bytes. Rendering and database timings require separate measurements.

Capture accepts an explicit HTTP loopback address with a port and a simple path, 1–50 sequential reads (six by default), 4 MiB per response, a five-second timeout and a one-minute limit on starting new reads. It never follows redirects or provides credentials. It discards response contents and omits addresses. Non-success status codes are marked failed. Transport or validation errors stop the command. Use a different file and a distinct operation label per URL. The default operation is `local.get`.

## Supply evidence from any runtime

An application can emit the same version 1 JSON with a monotonic clock. For a repeated read, use a fixed operation label and the same label for the two calls. This example is synthetic. Save it as `orders.json`.

```json
{
  "version": 1,
  "target": "typescript",
  "samples": [
    {
      "operation": "orders.list",
      "phase": "warm",
      "durationMs": 65,
      "bytes": 700,
      "file": "src/orders.ts",
      "line": 12,
      "calls": [
        {
          "kind": "query",
          "name": "orders.read",
          "startMs": 0,
          "durationMs": 33,
          "rowsRead": 600,
          "rowsReturned": 4,
          "indexed": false
        },
        { "kind": "query", "name": "orders.read", "startMs": 35, "durationMs": 24 }
      ]
    }
  ]
}
```

```sh
srijika performance inspect orders.json --json
srijika performance fix --preview orders.json
```

The report flags a repeated query label, a read above 20 ms and an unindexed scan worth investigating. Compare arguments and permissions before combining reads. Review an actual query plan on a disposable database before adding an index. The index hint requires `indexed: false`, at least 100 rows read and at least ten times as many reads as returned rows (using one for an empty result). For exclusively independent calls, set `independent: true` on each. Non-overlapping timings then produce a scheduling hint. Verify that repeated labels actually refer to equivalent requests. Preview never edits source, changes a database or executes a recommendation.

- Use `typescript`, `go`, `rust`, `python`, `browser` or `custom` as the target. Each file represents one target and 1–5,000 samples. Use one target per comparison.
- Supply `operation`, `phase` and nonnegative `durationMs` for each sample. Optional fields are `bytes`, `failed`, a project-relative source file paired with a one-based line, and up to 128 calls. Each call supplies a kind (`query` or `api`), name, relative start time and duration in milliseconds. Index and row evidence belongs to queries only.
- Use static labels of up to 80 characters starting with an ASCII letter and continuing with letters, numbers, dots, colons, underscores or hyphens. Never include identities, addresses, secrets, raw queries, headers or record data. Reports can repeat supplied labels and code locations. The reader checks for unknown fields, bounds files to 2 MiB, and requires a regular, single-link file within the project. Run locally and keep real traces out of version control.
- The CLI reads `srijika.trace.json` by default. Select another project with `--project` and pass file paths relative to that root. Use `--json` for stable, machine-readable summaries. A trace capture always prints JSON.

## Put a limit on the work

Save a budget as `srijika.performance.json` or select a different file with `--budget`. Adjust limits using a stable representative environment.

```json
{
  "version": 1,
  "cold": { "medianMs": 1500 },
  "warm": { "minSamples": 20, "medianMs": 300, "p95Ms": 500, "maxBytes": 65536 }
}
```

```sh
srijika performance check --strict
srijika performance benchmark candidate.json --baseline previous.json --strict --json
```

Each present phase applies its thresholds independently to each operation. Add `maxCalls` when every sample supplies the calls array. A byte or call budget fails without that evidence. A percentile budget requires at least 20 samples. A failed request or too few samples for `minSamples` prevents a timing verdict and produces a separate finding. The median averages the middle pair for an even count. The 95th percentile uses nearest rank. The report includes failures and missing phases. It compares operation labels and phases in both directions, and rejects different target names. A median increase over 10% produces a finding by default when a baseline is supplied. Set `maxRegressionPercent` for a different tolerance and supply a baseline when using that option.

Check and benchmark return a nonzero exit for any finding under `--strict`. Without it they report findings for review. Invalid arguments or files fail regardless of mode. A clean report only covers the supplied evidence.

## Reproduce the contract in CI

In a source checkout with Node, Python, Go and Rust available, run these commands.

```sh
pnpm cli:build
bash examples/performance/verify.sh
```

Each program filters and sorts a synthetic price list and emits one first observation and 20 repeat observations. CI validates the shared format, sample counts and percentile calculation without a network speed threshold. A deterministic 10 ms to 12 ms change must fail a strict check at the default 10% tolerance. The examples exercise the reporting contract. They do not rank backend runtimes. To compare equivalent authenticated workloads, use the [backend benchmarks](BACKEND_BENCHMARKS.md) and [Python benchmarks](BACKEND_PYTHON_BENCHMARKS.md).
