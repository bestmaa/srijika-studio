# Plan and verify mixed workspace builds

Use a [version 3 workspace registry](MIXED_WORKSPACES.md) to preview build and
check targets across independent apps. Preview reads the project and writes no
artifacts. Pass changed workspace-relative paths from your diff, including
renames or deletions.

```sh
srijika workspace build . --changed apps/web/src/features/home/Home.ui.tsx --json
srijika workspace build . --changed apps/api/src/features/orders/pricing.ts,packages/contract/index.ts --json
```

The plan lists each target's checks, toolchain choice for declared scripts,
output when known, dependencies and reasons for selection. The planner seeds
the saved graph from each changed file and follows reverse connections through
imports, public package entries, generated clients and routes. An unresolved
or deleted path, hidden dependency, lockfile, registry, or toolchain change
widens the plan to all registered targets. No changed paths also selects the
complete workspace.

## Execute a reviewed plan

Review the scripts and their listed lifecycle steps. Execute only in trusted
workspaces with the intended package manager and dependencies available. Repeat
the same change list or full mode when you pass its `planId`.

```sh
srijika workspace build . --changed apps/web/src/features/home/Home.ui.tsx --apply "$PLAN_ID" --json
```

Source edits, toolchain input changes, registry changes or disclosure changes
invalidate a reviewed plan. The runner checks the inputs before each job and
before and after publishing a built-in artifact. It keeps diagnostics and
script output local to the affected project workflow. A failed dependency
blocks its consumers, and stale input stops further execution. Review a fresh
plan after fixing a failure.

| Target                                                                          | Execution under the reviewed plan                                                                                                        |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Managed standalone TypeScript API                                               | Run backend architecture and declaration checks and produce the public OpenAPI artifact. Run a declared `typecheck` script if available. |
| React application                                                               | Check ownership and TSX visual compatibility, then run its declared `typecheck` and `build` scripts.                                     |
| Shared package                                                                  | Run its declared `typecheck` and `build` scripts.                                                                                        |
| Browser project                                                                 | Run the browser project checks for its directly served files.                                                                            |
| Other backend targets, nested services, or missing or withheld required scripts | Report manual verification. Use the owning project's strict check and build commands.                                                    |

No project scripts run during preview, and the runner does not install
dependencies. The parent and app [disclosure policies](CONTEXT.md) govern
reported paths and scripts. A whole target withheld by policy blocks apply
because the plan cannot represent the complete workspace.

The reproducible API output contains one public file at
`<app>/.srijika/build/<inputRevision>/openapi.json`. The revision covers bytes
and workspace-relative paths for the app, transitive dependency inputs,
workspace configuration and lockfiles, disclosure revisions, and the versioned
generator and compiler. Build automation can restore this file through the same
guarded publisher. A second build accepts identical bytes and preserves
conflicting or hand-edited artifacts for local review.

## Verify a release

Preview complete verification even if your affected builds passed.

```sh
srijika workspace build . --full --json
srijika workspace build . --full --apply "$FULL_PLAN_ID" --json
```

Resolve every failed, blocked or manual target and run the owning projects'
complete test suites and any separate strict checks required for their runtime.
A selected build proves the planned checks and outputs for a development
change. Full mode reruns every supported target across the registry and
requires any unsupported work to be completed separately.

## Compare outputs and time

Run the public mixed-workspace fixture from the repository root.

```sh
SRIJIKA_BUILD_BENCHMARK=1 pnpm exec vitest run --project unit tests/unit/workspace-build.unit.test.ts
```

The fixture executes five successive edits to a managed API, React app and
shared package. Each edit compares the resulting outputs with a separate clean
full build of the same sources. The test requires every expected target and
checks artifact bytes, including outputs retained from prior plans. Timings
include planning, freshness validation and actual execution.

On Node.js 22.23.4 under Linux WSL2 on a Ryzen 7 8700G, every affected run
matched all three clean artifacts. Each row is one successive edit.

| Edit                  | Affected rebuilds | Full rebuilds | Affected ms | Clean full ms |
| --------------------- | ----------------: | ------------: | ----------: | ------------: |
| UI source             |                 1 |             3 |       767.9 |       1,302.7 |
| Server implementation |                 1 |             3 |       557.9 |       1,285.4 |
| Shared contract       |                 2 |             3 |       990.2 |       1,259.3 |
| Lockfile              |                 3 |             3 |     1,252.4 |       1,255.1 |
| Unmapped path         |                 3 |             3 |     1,232.2 |       1,253.9 |

The lockfile and unmapped cases kept the full scope. Filesystem and process
startup costs vary with host load and project size.

## Local storage

See [verified local build reuse](BUILD-CACHE.md) for opt-in OpenAPI caching. Workspace execution checks [storage policy](ARTIFACTS.md) before starting and checks the generated file size again before publishing. Configure a positive `buildBytes` estimate when using a quota or minimum free space. A pending cleanup requires recovery before another build.
