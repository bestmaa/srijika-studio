# Native and web build plans

Use `srijika workspace discover . --cargo --json` to find [crate IDs and target entry files](CARGO-TARGETS.md). A project can opt in by adding a reviewed `srijika.cargo-build.json`. Example matrix for a shared Rust library, a native host and a browser application follows.

```json
{
  "version": 1,
  "compiler": "rust-1.97.1",
  "environment": "locked-linux-v1",
  "targets": [
    {
      "id": "host",
      "platform": "native",
      "triple": "x86_64-unknown-linux-gnu",
      "profile": "release",
      "crate": "host/Cargo.toml",
      "target": "host/src/main.rs"
    },
    {
      "id": "browser",
      "platform": "web",
      "triple": "wasm32-unknown-unknown",
      "profile": "release",
      "crate": "web/Cargo.toml",
      "target": "web/src/lib.rs",
      "features": ["extra"],
      "flags": ["-Copt-level=1"],
      "generator": "inline-wasm-v1",
      "consumers": ["ui"]
    }
  ]
}
```

Identifiers in this example stand in for fingerprints from a trusted host. Pin the actual compiler, linker, toolchain, dependencies, host adapter, environment inputs and binding generator. Change the appropriate fingerprint whenever its implementation or configuration changes. Keep secrets out of the matrix.

## Preview and selection

```sh
srijika workspace build . --cargo --changed ui/index.js --cache local --json
srijika workspace build . --cargo --changed shared/src/lib.rs
srijika workspace build . --cargo --platform native --full
srijika workspace build . --cargo --platform web --full
```

| Change                                      | Native                   | Browser                                          |
| ------------------------------------------- | ------------------------ | ------------------------------------------------ |
| UI consumer only                            | Skipped                  | Checks upstream artifacts and rebuilds consumers |
| Shared exported type                        | Rebuilds affected crates | Rebuilds affected crates, bindings and consumers |
| Web feature, flag, profile or target triple | Independent keys         | New crate and dependent keys                     |
| Generator or binding manifest               | Independent keys         | New binding and consumer keys                    |
| Compiler or common environment              | New keys                 | New keys                                         |

Use a full preview after changing the matrix or toolchain. A full build includes every selected target. Leave the cache off for an independent clean comparison. An affected build takes exact workspace-relative paths. Unknown changes or incomplete static mappings widen verification. Incomplete Cargo evidence disables reuse. Inspect `unknown` and ensure the host covers custom generation, host-only build dependencies and external dependencies before accepting a release.

The matrix accepts up to 16 targets, 64 total consumer directories and 256 planned steps. Native entries can select a library or binary. A browser entry selects a wasm32 dynamic library and declares a generator fingerprint. Profiles are `dev` and `release`. Default features are enabled unless `defaultFeatures` is false. The planner conservatively includes local non-development dependency candidates, including optional paths. The host owns exact feature resolution, compiler invocation, generator behavior and release verification. Consumer directories are dedicated browser inputs and cannot contain discovered Cargo sources.

## Apply in a trusted host

The CLI previews the plan without running project commands. The public SDK provides the apply path.

```ts
import { planCargoBuild, runCargoBuild, type CargoBuildHost } from '@srijika/mcp-server';

async function release(root: string, reviewed: string, host: CargoBuildHost) {
  const options = { platform: 'web', full: true, cache: 'local' } as const;
  const plan = await planCargoBuild(root, options);
  if (plan.planId !== reviewed) return plan;
  return runCargoBuild(root, { ...options, planId: reviewed }, host);
}
```

The SDK also accepts a `matrix` object instead of a file. Review the complete plan and only use an approved host. The matrix does not grant authority to execute commands or supply arbitrary flags. Validate each tool, flag and permission against host policy. Keep compiler scratch space and published files isolated per target outside the source tree.

- `fingerprints(step)` returns the actual compiler and environment identifiers, plus the generator for binding steps. Any mismatch stops execution.
- `build(step, inputs)` receives copies of verified dependency bytes keyed by step ID. Return one nonempty byte array per step, up to 32 MiB each and 128 MiB in total. Bundle related files into one deterministic artifact if needed.
- `verify(step, bytes)` checks both built and restored artifacts. Return true only after validating the output for this target. Optional `publish(step, bytes)` receives verified copies. Stage releases separately until every step succeeds. Do not execute cached binaries as a validation shortcut.

The opt-in local cache uses a project-bound receipt under the existing artifact ownership rules. Each step's `output` identifies a separate cache directory. Keys cover the platform, role, target, triple, feature set, flags, profile, compiler, environment, source revisions, dependencies and applicable generation inputs. The archive must match its receipt, byte count, digest and current upstream byte digests. A changed source invalidates a reviewed plan. A missing or untrusted entry triggers a build. A busy, conflicting or unwritable cache can leave `cached: false`. Inspect artifact inventory and storage policy before cleanup. The runner leaves unverified files untouched.

## Measured comparison

Run `SRIJIKA_CARGO_BUILD_BENCHMARK=1 pnpm exec vitest run --project unit tests/unit/cargo-build.unit.test.ts` on Linux with the two listed Rust targets and GNU time. The opt-in test compiles a local shared library twice, links a native program and a browser module, checks the module's export, generates an inline binding and assembles a UI consumer. It compares all six digests. A local Rust 1.97.1 run produced these observations.

| Run                          | Elapsed ms | Reused crate outputs | Peak compiler KiB | Host high-water KiB | Cache bytes |
| ---------------------------- | ---------: | -------------------: | ----------------: | ------------------: | ----------: |
| Cold                         |      976.3 |                    0 |             85028 |              273896 |      352029 |
| Repeated                     |      608.9 |                    4 |                 0 |              279272 |      352029 |
| Web feature and flag changed |      692.8 |                    2 |             82492 |              281064 |      358704 |
| Same changes, cache off      |      750.0 |                    0 |             85168 |              281320 |      358704 |

The stripped binary was 337696 bytes and the browser module was 70 bytes. The changed web digest differed from the initial build and matched the clean comparison. The repeated run launched no compiler. Compiler memory is the largest compiler invocation's resident peak, and the host figure is the cumulative test process high-water mark. Cache size sums archive and metadata bytes retained across runs, excluding temporary compiler files and filesystem overhead. The cache-off run left existing entries untouched. Compiler upgrades are checked separately by changing the compiler fingerprint and asserting every step key changes.
