# Compare native and WebAssembly builds

This optional local benchmark runs a reviewed [Rust fixture](../scripts/wasm-benchmark/fixture.rs) through two entry points. Each allocates a 64 KiB page, fills 16,384 words using 256 mixing rounds per word and returns checksum 986318111. The browser version exports `initialize()` and linear memory. The native version signals readiness on stdout and waits for an initialization request.

## Static inspection

For an unknown artifact use only the read-only size command. It reads one regular file of up to 16 MiB and prints its SHA-256 digest, raw bytes and gzip level 9 bytes. It never compiles, instantiates or launches the input. The summary and comparison commands read JSON data only.

```sh
runner=scripts/wasm-benchmark/run.mts
node --experimental-strip-types "$runner" inspect path/to/module.wasm
```

## Establish a local baseline

Use a trusted checkout with workspace dependencies installed, a local Rust compiler with the native and `wasm32-unknown-unknown` targets and the pinned headless Chromium runtime installed. Use a quiet machine, stable power settings and the same runtime versions on both runs. No service, registry access or package build scripts are needed. Use fresh private output directories.

```sh
runner=scripts/wasm-benchmark/run.mts
node --experimental-strip-types "$runner" build /tmp/fixture-first
node --experimental-strip-types "$runner" review /tmp/fixture-first
```

Review the fixture, toolchain, flags, provenance and **both artifacts** before allowing execution. The source hash is pinned in the runner. Build uses the release settings listed in the report and never launches the fixture. Review hashes both outputs and their build description. An approval digest binds the review to those bytes. It does not establish provenance or sandbox code. Never take approval from an untrusted manifest or feed the output of review directly into measurement.

After confirming the review, set `APPROVAL` to its displayed value. Measurement runs the native bytes in a fresh private copy and the web bytes in an offline page. The program inherits local process privileges. Do not execute unknown builds. A changed output invalidates the digest.

```sh
node --experimental-strip-types "$runner" measure /tmp/fixture-first "$APPROVAL" > first.json
node --experimental-strip-types "$runner" summary first.json
```

Repeat the build, review and measurement in a second directory, using its own approval and a new file such as `next.json`. Do not overwrite a previous result.

```sh
node --experimental-strip-types "$runner" compare first.json next.json
pnpm exec vitest run tests/unit/wasm-benchmark.unit.test.ts
```

## Reading the samples

The first row is the first use in this run. The next 20 rows form the repeated sample. Each row holds startup microseconds, initialization microseconds, linear memory bytes before and after initialization, then the checksum. The median averages the two center repeat values. The p95 uses nearest rank. Maximum includes the first use.

- Native startup spans process creation through the ready message. Initialization uses a monotonic timer inside the program after the request arrives. Each sample starts a fresh process.
- Browser startup spans synchronous module compilation and instantiation on a fresh instance in the same page. Browser launch and transfer are excluded. Initialization times one export call. Browser caches may remain warm and timer resolution can quantize short samples.
- Linear memory measures the exported buffer immediately before and after the call. Growth is the difference. Native linear memory is unavailable. Process RSS, page residency, retained heap and peak memory are outside these counters.
- Raw and compressed sizes cover each executable alone, excluding bindings and transfer headers.

Comparison requires matching source, workload, target pair, compiler, build profile, operating system, architecture, CPU model, Node and browser versions. It rejects malformed samples, changed workload outputs and unsupported profiles. A missing runtime, failed execution or unavailable browser memory counter prevents a passing result. Missing measurements stay null. A failed sample invalidates that entire scenario.

Any size increase or increase in median, p95 or maximum initial memory or growth is flagged. For startup and initialization, a median or p95 increase must exceed both 10% and 100 microseconds. These are review thresholds. The first latency sample is shown separately. Comparison exits nonzero for regressions, incomplete measurements or incompatible runs.

## Recorded comparison

The [baseline](../scripts/wasm-benchmark/baseline.json) and [repeat](../scripts/wasm-benchmark/repeat.json) came from separate clean builds on Linux x64, Node 24.19.0, Rust 1.97.1 and Chromium 151.0.7922.34. Each completed 21 native and 21 browser samples. Times below are in microseconds.

| Host and build   | Startup first / median / p95 | Initialization first / median / p95 | Raw / gzip bytes | Initial / growth bytes |
| ---------------- | ---------------------------: | ----------------------------------: | ---------------: | ---------------------: |
| Native baseline  |           3000 / 2144 / 2471 |                  5206 / 5210 / 5731 |  353680 / 176851 |            unavailable |
| Native repeat    |           3085 / 2152 / 3731 |                5672 / 5240.5 / 6035 |  353680 / 176851 |            unavailable |
| Browser baseline |              400 / 100 / 200 |                  5500 / 5200 / 5500 |        441 / 298 |        1048576 / 65536 |
| Browser repeat   |              600 / 200 / 300 |                  5500 / 5300 / 5800 |        441 / 298 |        1048576 / 65536 |

Replaying the supplied comparison **exits 1**. It flags native startup p95, up 1260 microseconds. The executable hashes were identical. This pair demonstrates run variation and cannot establish a code slowdown. A separate run with an unavailable browser returned `runtime-missing` and kept both artifact sizes.

## Refresh without losing history

Keep the prior baseline, full candidate samples and comparison together for review. Investigate flags with repeated, alternating runs on the same host. Include failures and outliers. Check correctness and compatibility independently before accepting a change. Record the reason and reviewer decision when promoting a baseline. Use a new versioned pair for a compiler, profile, fixture or environment change. Preserve the prior pair for rollback and retain the regression tests.
