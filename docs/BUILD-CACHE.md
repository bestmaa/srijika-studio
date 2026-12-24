# Reuse a verified OpenAPI build

The [workspace build plan](WORKSPACE-BUILD.md) is read-only until you supply its ID. Local reuse is opt-in. Start with a trusted mixed workspace, review all targets and scripts, then copy the ID into the second command.

```sh
srijika workspace build . --changed apps/api/src/features/orders/orders.resource.ts --cache local --json
srijika workspace build . --changed apps/api/src/features/orders/orders.resource.ts --cache local --apply <planId> --json
```

A `restored` result still runs strict checks and checks the reviewed inputs before publishing. Only the built-in deterministic TypeScript OpenAPI job qualifies. Other scripts and unsupported outputs never use this cache.

If only `openapi.json` was removed, the output directory can remain empty.
On Windows the restore uses an exclusive file link when directory replacement
is unavailable. The temporary link is removed before verifying the result.
A filesystem that refuses safe publication returns a failed build. Keep any
existing hand edits and choose a clean output before retrying. Select `--full --cache off` for a fresh release plan and repeat those options with its new ID. This always runs the generator and compares existing immutable files. Review a conflicting output locally before moving it aside. Changing cache settings requires a fresh plan.

## Inputs and trust

The key binds the app and output names, source revision including transitive dependencies, configuration and lockfiles, check flags, generator version, compiler, runtime and platform. It includes the search path, home, Node environment and options, CI flag, timezone, locale and reproducible-build epoch in a digest. Keep the generator version in sync with changes to output semantics. External scripts with undeclared inputs are ineligible.

Local entries live in `.srijika/artifacts/cache/<key>`. Keep this directory out of version control. A successful target writes an immutable body and metadata under an exclusive lease. A private receipt outside the project is the publication point. Restore checks that receipt against the entire entry, current disclosure rules, metadata, digest and expected output type before using the guarded writer. Bodies over 4 MiB are skipped. Failures, partial directories, stale leases, links, tampering or unavailable local storage cannot supply a hit. A failed target remains failed. An incomplete entry can leave that key cold until local recovery. Do not edit the receipts.

Sharing is disabled unless you include `--cache local --cache-from ../trusted-tree` on both preview and execution. Only select a trusted local checkout. Both roots must have the same Git common directory, with reciprocal links for linked worktrees. A match still requires an identical key and an independent receipt for the selected checkout. A miss builds locally. No download or remote upload occurs.

## Reproduce the comparison

```sh
SRIJIKA_BUILD_BENCHMARK=1 pnpm exec vitest run tests/unit/workspace-build-cache.unit.test.ts
pnpm --filter @srijika/developer-engine exec vitest run test/build-cache.test.ts
```

A Linux run on Node.js 22.23.4 used a fresh SQLite API with an orders resource. Each wall time includes planning and execution.

| Run                                       | Hits / eligible |   Time |      Output |
| ----------------------------------------- | --------------: | -----: | ----------: |
| Clean                                     |           0 / 1 | 269 ms | 5,423 bytes |
| Remove only the generated file and repeat |           1 / 1 | 246 ms |   identical |
| Change the root lockfile                  |           0 / 1 | 257 ms |   identical |

Two entries reached 11,196 bytes of cache file contents, excluding filesystem overhead, private receipts and the generated outputs. The test compares the entire output byte for byte. Times are single observations, not a speed guarantee. Skipping generation can save less time than validating small outputs. Separate tests check contention, input, flag and toolchain invalidation, failed builds, project boundaries, damaged files, shared links and worktree selection.
