# Verify ownership and language types together

Create a workspace and check it from a trusted checkout. A dry run previews
the selection without installing dependencies, opening a database or running
a native build.

```sh
srijika backend workspace create shop --target typescript --mode hybrid --database sqlite --strict
cd shop
pnpm install
srijika workspace check . --strict
srijika workspace check . --strict --json
```

The creation flag records `"strict": true` in `srijika.backend.json`. To repeat
a selection, use `srijika backend workspace create ../copy --config srijika.backend.json`.
Choose flags or a config file for one invocation. Existing version 1 files
work unchanged. The ordinary `workspace check` keeps its existing behavior.
Explicitly pass `--strict` at verification time to allow execution of compilers.
Build dependencies and build scripts can run code. Use an isolated, trusted
checkout without production credentials.

## Read a check

1. Validate the workspace manifest, app boundaries and shared client imports.
   If that fails, fix the workspace first. No compiler starts. The TypeScript
   check also rejects imports into sibling apps resolved through path aliases.
2. Check ownership, private imports, dependencies and meaningful source line
   budgets using the API language analyzer. Check resource declarations and
   bindings separately in managed and hybrid workspaces.
3. Run the API language check and check each selected frontend independently.
   A compiler failure and an ownership failure can appear together. A missing
   prerequisite or failed layer returns a nonzero exit status.

| API target | Strict language check                                      | Prerequisites                                                                                                                                                 |
| ---------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TypeScript | TypeScript program and diagnostics with no emit            | Install the workspace dependencies. Enable `strict`, `exactOptionalPropertyTypes` and `noUncheckedIndexedAccess` without disabling individual strict options. |
| Go         | `go build -mod=readonly -o <null device> ./...` in the API | Install the Go version required by the module. SQLite may require a C compiler.                                                                               |
| Rust       | `cargo check --all-targets --locked` in the API            | Install the project's Rust toolchain and keep its lockfile up to date.                                                                                        |
| Python     | Strict type analysis of a temporary source snapshot        | Supply `--checker` with an absolute path to a trusted Pyright executable or entry script.                                                                     |

```sh
srijika backend workspace create ../worker --target python --mode architecture-only --strict
srijika workspace check ../worker --strict --checker /opt/project-tools/bin/pyright
```

Native compilers may download dependencies and maintain build caches.
For checked-out native applications restore generated bindings first using
the project's README. An architecture-only service keeps its own host and
libraries. Its resource contract layer reports `skipped`.

Use `--project-id seller` to check one service dashboard and the API on which
it depends. Other dashboards report `skipped`. All workspace import boundaries
still apply. For an existing React workspace, the command runs its normal
architecture and visual checks and verifies each selected TypeScript project.
A partial adoption report fails this strict check.

The JSON result includes `scope`, `passed` and a `layers` list. Each layer has
an app, name, status and details. Look for `missing` when a checker or config
is unavailable. A failed compiler returns diagnostic text under `failed`.
Run the full unfiltered check in CI alongside tests, production builds,
database integration and browser tests. A type check alone does not verify
runtime behavior.

## Choose an independent host

See [backend selection](BACKEND_SELECTION.md) for supported hosts and headless
choices. JavaScript projects can continue to use their existing browser
libraries and `srijika check ./web --code --check-js`. Keep standalone browser
projects separate from typed service apps. Strict service checks reject
untyped application files, excluded source files and disabled type checks.
If an API or dashboard file disables checking with a leading `@ts-nocheck`
directive, the report identifies its path. Remove the directive and rerun
the check to see the underlying type errors.

## Repeat checks during development

In 0.16.0, use `--incremental` with `--strict` to reuse successful TypeScript
checks across local invocations. Start from a declared workspace. For separate
apps without a manifest, first [find their project roots](WORKSPACE-DISCOVERY.md).

```sh
srijika workspace check . --strict --incremental
# Edit a dashboard, then rerun the same check.
srijika workspace check . --strict --incremental --json
```

The first run checks every selected layer. On later runs, a TypeScript layer
with the same inputs reports `passed (reused)` or `"reused": true` in JSON.
After an edit to a single dashboard, the other dashboard and the TypeScript
API can reuse their results. The compiler resolves the project again before
reusing diagnostics. Reuse requires matching source and dependency contents,
module lookups, compiler settings and versions. Changes to workspace manifests,
lockfiles, shared code, API inputs or TypeScript configuration invalidate the
shared fingerprint. Each failed check runs again until it passes.

Only fingerprints of successful checks are saved as `strict-*.json` under
`.srijika-graph-cache` in `XDG_CACHE_HOME` or the home directory. Missing,
damaged or inaccessible records trigger fresh checks. Projects with TypeScript
project references and workspaces that exceed the scan budget also fall
back to full diagnostics. Ownership, visual checks, workspace boundaries,
contracts and non-TypeScript compilers still run for their selected scope.

For CI and releases use `srijika workspace check . --strict` without a project
filter. Supply the Python checker when required. Full checks remain the
default, and setting `CI=true` disables reuse even if `--incremental` was passed.
