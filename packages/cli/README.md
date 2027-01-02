<img src="https://raw.githubusercontent.com/bestmaa/srijika-studio/main/apps/studio/src-tauri/icons/128x128.png" width="64" height="64" alt="Srijika Studio" />

# Srijika CLI

See [Srijika Guard](https://github.com/bestmaa/srijika-studio/blob/main/docs/GUARD.md) for the 0.32.0 source workflow, including live checks, approved test plans, module policies and strict completion.

The Srijika CLI is the fast, scriptable adapter for the same Feature → Slot → Part contract used by Studio and the VS Code extension.

[Code-first guide](https://srijika.com/docs/code-first-plan/) · [Database setup](https://srijika.com/docs/backend-setup/) · [Typed clients](https://srijika.com/docs/typed-consumers/) · [Modules](https://srijika.com/docs/modules/) · [Change context](https://srijika.com/docs/context/) · [Browser projects](https://srijika.com/docs/browser-games/)

[Upgrade an existing workspace](https://srijika.com/docs/workspace-upgrade/) without moving your applications. In a version 3 registry run `srijika workspace view .` to open a local dependency map. Select **Activity** or run `srijika goals dashboard --project . --storage --json` for project progress.

Try the [product workflow](https://srijika.com/docs/product-workflow/) with CLI 0.31.1. Preview a game with `srijika create harbor --blueprint game --json` or a service with `srijika create bistro --blueprint restaurant --json`. Review the destination and repeat with `--apply` and the returned plan ID. Use `srijika policy . --json` to inspect the rules in a project.

For several steps, [review a work goal](https://github.com/bestmaa/srijika-studio/blob/main/docs/WORK-RUNNER.md) and run independent checks in parallel. Learn about [whole-pack changes](https://github.com/bestmaa/srijika-studio/blob/main/docs/PACK-LIFECYCLE.md), [level generation](https://github.com/bestmaa/srijika-studio/blob/main/docs/LEVEL-WORKFLOW.md) and [local inspection sessions](https://github.com/bestmaa/srijika-studio/blob/main/docs/LIVE-INSPECTION.md).

Start with `srijika workspace discover .` to locate projects. Run `srijika task orders/field/note` in a generated service workspace for a list of owners, contracts, callers and tests. Add `--profile auto` for budgeted compact facts. See [change planning and local decisions](https://srijika.com/reference/tasks/) and [feature recipes](https://srijika.com/reference/feature-recipes/).

Use `srijika workspace sync . --json` to preview a mixed registry or reconcile a version 3 registry. Review the additions, removals and conflicts before using `--apply <revision>`. See [workspace sync and rename recovery](https://github.com/bestmaa/srijika-studio/blob/main/docs/WORKSPACE-SYNC.md).

Run `srijika workspace inspect . --json` or `srijika workspace check . --json` on a version 3 registry for a read-only inventory or source checks. In a trusted checkout, run `srijika workspace check . --strict` for [compiler checks and architecture coverage](https://github.com/bestmaa/srijika-studio/blob/main/docs/STRICT-WORKSPACES.md#check-a-mixed-registry-in-one-command). Add `--project-id web` to select one app and its declared dependencies.

Run `srijika workspace compare ./baseline ./candidate` to [review public changes and affected callers](https://github.com/bestmaa/srijika-studio/blob/main/docs/WORKSPACE-COMPARE.md) across two local workspace revisions.

For repeated local Go architecture checks, run `srijika backend check . --architecture-only --target go --incremental`. The first run checks the whole build. Later runs recheck edited packages and their direct and indirect importers while preserving other diagnostics. See [Go cache contents and limits](https://github.com/bestmaa/srijika-studio/blob/main/docs/BACKEND_GO_ARCHITECTURE.md#recheck-changed-go-packages).

The [0.31.1 backend quickstarts](https://github.com/bestmaa/srijika-studio/blob/main/docs/BACKEND_PATHS.md) cover architecture checks, managed resources, hybrid actions and a custom adapter. Use the matching VS Code extension and MCP server for native projects. [Rehearse the upgrade from 0.11.0](https://github.com/bestmaa/srijika-studio/blob/main/docs/BACKEND_UPGRADE.md) on a staging copy.

Run `npm install --save-exact @srijika/cli@0.31.1` in your project. Check `./node_modules/.bin/srijika --version`. Keep the package available at runtime for a TypeScript service using its server or adapter. Go and Rust use the CLI at build time and run as compiled executables. A [Python API](https://github.com/bestmaa/srijika-studio/blob/main/docs/BACKEND_PYTHON_PATHS.md) runs on Python 3.11+ with only the dependencies of your chosen host and database.

See the [inspection walkthrough](https://srijika.com/reference/inspection/) for compact context, workspace checks and feature plans. The [installation guide](https://srijika.com/reference/branding/) explains where the Studio logo appears.

Run `srijika artifacts preview --project .` to [inspect owned build outputs and simulate a storage budget](https://github.com/bestmaa/srijika-studio/blob/main/docs/ARTIFACTS.md).
Use `srijika claims list` to [coordinate parallel edits to files, symbols and generated outputs](https://github.com/bestmaa/srijika-studio/blob/main/docs/EDIT-CLAIMS.md).

Use `srijika worktrees create` to [review an isolated checkout for an active goal](https://github.com/bestmaa/srijika-studio/blob/main/docs/GOAL-WORKTREES.md).

## Review a module installation

On a standalone API, run `srijika module status --project shop --json` to check installed versions and local edits. For a service workspace, use the workspace root and add `--app api`. Follow the [SQLite example](https://srijika.com/reference/module-commands/#try-a-bundled-module-on-sqlite) to preview an install and inspect its dependencies. Review database migrations separately.

To reuse source in another project, [extract a feature](https://srijika.com/reference/feature-export/) and [pack a local archive](https://srijika.com/reference/local-module-archives/). Each destination has its own installation plan. See [upgrade and recovery](https://srijika.com/reference/module-commands/#review-upgrades) before replacing managed files.

## Inspect just one dependency

In the [Orders example](https://srijika.com/reference/context/#run-the-example), save a Compact V2 response locally. Preview a single relationship before asking for it.

```sh
srijika context file:entry.ts --layer 1 > page.json
item=file/apps/api/src/features/orders/leaf.ts
srijika expand "$item" --page page.json --layer 2 --estimate
srijika expand "$item" --page page.json --layer 2 --tokens 200
```

Keep the page private. Layer 3 requests verified source evidence. Layer 4 lists nearby dependencies and callers. Start over after the source or disclosure rules change. For a broad review, compare the estimates with a single detailed query.

Inspect an existing trace with `srijika performance inspect` and apply budgets with `srijika performance check --strict`. Follow the [measurement guide](https://srijika.com/docs/performance/) for local capture and comparison.

From a Git checkout, use `srijika change-context --working-tree --json` to [review saved changes](https://srijika.com/docs/workspace-upgrade/#review-a-commit). [Local usage recording](https://srijika.com/reference/usage/#enable-recording-for-one-checkout) is optional.

## Check an existing backend

Run `srijika backend check [directory] --architecture-only [--json]` to check JavaScript or TypeScript ownership, dependencies and the default 28-line limit offline. Set `maxMeaningfulLines` in a version 1 `srijika.rules.json` at the backend root to change the limit. Keep your own server and libraries. See the [adoption guide](https://github.com/bestmaa/srijika-studio/blob/main/docs/BACKEND_ARCHITECTURE_ONLY.md) for package aliases and mixed workspaces.

Add `--target rust` for [Rust modules, Cargo aliases and macro dependencies](https://github.com/bestmaa/srijika-studio/blob/main/docs/BACKEND_RUST_ARCHITECTURE.md) or `--target go` for [Go packages and workspaces](https://github.com/bestmaa/srijika-studio/blob/main/docs/BACKEND_GO_ARCHITECTURE.md).

See the [Python support matrix and host switch](https://github.com/bestmaa/srijika-studio/blob/main/docs/BACKEND_PYTHON_PATHS.md) for plain projects, SQLite, managed APIs and a separate worker. WSGI works with Python 3.11+ and its standard library. ASGI needs an async server. Only the FastAPI example needs FastAPI.

For an existing Python service, run `srijika backend check ./service --architecture-only --target python` with a build that includes the Python analyzer. [Check public imports and split long functions](https://github.com/bestmaa/srijika-studio/blob/main/docs/BACKEND_PYTHON_ARCHITECTURE.md) without installing the application dependencies. Use [the separate type check](https://github.com/bestmaa/srijika-studio/blob/main/docs/BACKEND_PYTHON_TYPES.md) for annotations, optional fields and custom bindings. With a CLI build that offers `--generator python`, [generate a Python service](https://github.com/bestmaa/srijika-studio/blob/main/docs/BACKEND_PYTHON_SERVICE.md) and call it directly.

## Choose a backend

Run `srijika backend workspace options` to see supported combinations or `srijika backend workspace create shop --interactive` to select them. See [languages, modes, adapters and configuration replay](https://github.com/bestmaa/srijika-studio/blob/main/docs/BACKEND_SELECTION.md). TypeScript and Hono remain the default.

With a source build that lists Python, run `srijika backend workspace create shop --target python --adapter wsgi --database sqlite --apps admin`. The [Python workspace guide](https://github.com/bestmaa/srijika-studio/blob/main/docs/BACKEND_PYTHON_WORKSPACE.md) covers direct workers, a custom host, ASGI, WSGI, FastAPI and existing projects.

Rust and Go default to PostgreSQL. Use `srijika backend workspace create shop --target go --database sqlite --dry-run` to preview local setup. Substitute `rust` for Go. See [native SQLite builds and reviewed transfer to PostgreSQL](https://github.com/bestmaa/srijika-studio/blob/main/docs/BACKEND_NATIVE_SQLITE.md).

## Create an API

```sh
npx @srijika/cli backend workspace create shop --database pglite --apps admin,seller
npx @srijika/cli backend check shop/apps/api
npx @srijika/cli backend migrate plan shop/apps/api
npx @srijika/cli backend migrate apply shop/apps/api
```

Use `--database postgres` with `DATABASE_URL` for a PostgreSQL server.
Omit `--apps` for an API-only workspace. New admin workspaces open a [first-owner setup form](https://srijika.com/docs/backend/#create-the-first-owner) at `/admin`. Read the installation code from `apps/api/.srijika/owner-setup.txt` after the first visit. Save the recovery code and sign in. Use **Team access** to manage staff and grant roles access by method and URL. Choose `--auth custom` to start with the editable token example.

### Choose a service module

Run `srijika add --list --json` to inspect dependencies and support for TypeScript, Go, Rust and [Python providers](https://github.com/bestmaa/srijika-studio/blob/main/docs/BACKEND_PYTHON_MODULES.md). Preview `srijika add settings --project shop --app api --dry-run --json` before applying the reviewed plan. See the [support table and native setup](https://srijika.com/docs/modules/#module-support-by-target) for required providers and separate migration steps.

### Serve a static admin

For a starter with built-in accounts, run `srijika backend admin build shop --out admin-dist --mount /ops/desk --brand "Test Kitchen"`. Point `SRIJIKA_ADMIN_DIST` on the API at the absolute output directory and restart the service. The [static admin guide](https://github.com/bestmaa/srijika-studio/blob/main/docs/BACKEND_STATIC_ADMIN.md) covers TypeScript, Go, Rust, Python, same-origin hosting and disabling the panel.

### Run background jobs

Use [scoped data access](https://srijika.com/reference/backend_data_access/) from `@srijika/cli/data` for request-level reuse, batched reads and changes since a revision. Keep authorization on the server and invalidate affected entries after writes.

CLI 0.31.1 exposes `openQueue` and `createWorker` from `@srijika/cli/queue`. See the [background job guide](https://github.com/bestmaa/srijika-studio/blob/main/docs/BACKEND_QUEUES.md) for a restart example, delivery guarantees and how to connect the notifications module.

### Cache an authorized read

CLI 0.31.1 exposes `memoryCache` and `slotCache` from `@srijika/cli/cache`. Caching is off by default. The [cache guide](https://github.com/bestmaa/srijika-studio/blob/main/docs/BACKEND_CACHE.md) compares both providers with uncached reads and checks access after revocation.

### Share a PostgreSQL history

For externally owned tables, use `srijika backend discover [directory] --schemas legacy,public --json`. See [read-only discovery and reviewed mapping](https://github.com/bestmaa/srijika-studio/blob/main/docs/BACKEND_DISCOVERY.md) for partial adoption and verification.

Compare `srijika backend migrate plan [directory] --target rust --dry-run` with the TypeScript plan. Changing only bindings leaves the schema unchanged. Use `backend migrate inspect` to check pending versions and `backend migrate apply --review <reviewId>` when review is required. Run `backend migrate verify [directory] --target rust` with only the runtime `DATABASE_URL`. See [PostgreSQL deployment and rollback](https://github.com/bestmaa/srijika-studio/blob/main/docs/BACKEND_POSTGRES.md).

### Inspect the backend model for generators

Run `srijika backend check [directory] --json --summary` for status, counts and up to eight findings. Only `passed` exits 0. Remove `--summary` to get the full report. See [backend verification](https://github.com/bestmaa/srijika-studio/blob/main/docs/BACKEND_COMPILER.md#verify-a-change-with-a-small-report) for limits and a reproducible comparison.

Use `srijika backend ir [directory]` for the portable server model, `srijika backend ir --schema` for its JSON Schema and `srijika backend ir [directory] --locations` for the separate source map. Keep the model private. Use `backend export` for frontend clients. Existing `backend check --json` consumers can keep their reader. See the [backend IR guide](https://github.com/bestmaa/srijika-studio/blob/main/docs/BACKEND_IR.md) for a generator example.

Run `srijika backend export [directory] [--target typescript|rust|go|python] [--previous contract.json] [--react] [--json]` for OpenAPI, a typed Fetch client and optional hooks. Supply the approved contract with `--previous` to [check compatibility before rollout](https://github.com/bestmaa/srijika-studio/blob/main/docs/BACKEND_PUBLIC_API.md). Breaking changes produce a report and exit status 1.

Preview server-side TypeScript with `srijika backend generate [directory] --dry-run --json`. Review the changes and repeat with `--apply <planId>` in place of `--dry-run`. The optional `--target` selects input bindings. See [backend generation](https://github.com/bestmaa/srijika-studio/blob/main/docs/BACKEND_GENERATION.md) for file ownership and a custom generator.

For a [Rust service](https://github.com/bestmaa/srijika-studio/blob/main/docs/BACKEND_RUST_SERVICE.md), use `--generator rust` for both preview and apply. The [Orders example](https://github.com/bestmaa/srijika-studio/tree/main/examples/rust-orders) builds a locked Cargo package and uses an in-memory store and newline-delimited JSON.

### Connect a custom HTTP host

Run `srijika backend bindings [directory] [--target typescript|rust|go|python] [--json]` to inspect [named implementations and route ownership](https://github.com/bestmaa/srijika-studio/blob/main/docs/BACKEND_BINDINGS.md). Use the same `--target` with `backend ir` to validate that mapping and emit the portable model. Both commands default to TypeScript and read sources without starting a server.

CLI 0.31.1 exposes adapter v1 via `@srijika/cli/adapter` for declared resource operations. Import `RuntimeBindings` as a type from `@srijika/cli/backend`. The 0.11.0 release predates the adapter entry point. See the [adapter author guide](https://github.com/bestmaa/srijika-studio/blob/main/docs/BACKEND_ADAPTERS.md) for a standalone example and capability checks.

Use [`@srijika/cli/adapter-test`](https://github.com/bestmaa/srijika-studio/blob/main/docs/BACKEND_ADAPTER_TESTS.md) to test a custom host locally or in CI and produce a versioned JSON report.

For optional inspection and verification, builds advertising `extension-v1` expose `@srijika/cli/extension` and `@srijika/cli/extension-test`. See the [extension SDK quickstart](https://github.com/bestmaa/srijika-studio/blob/main/docs/EXTENSION-SDK.md) for capability discovery, process messages and conformance checks. Ordinary CLI commands require no providers.

## Create a frontend

```bash
npm create srijika@latest
# Project name: my-app

# Or pass the name directly:
npm create srijika@latest my-app
# Opt into TanStack React Query only when the app needs server-cache lifecycle:
npx @srijika/cli create my-query-app --react-query
npx @srijika/cli doctor
npx @srijika/cli add feature Dashboard --hook --logic --types
npx @srijika/cli add behavior-hook Keyboard --in src/features/home
npx @srijika/cli add store-slice Filters --in src/features/home
npx @srijika/cli add shared-ui ActionButton --types
npx @srijika/cli add shared-widget UserMenu --hook --store --types
npx @srijika/cli add shared-capability Auth --hook --logic --api --types
npx @srijika/cli check
npx @srijika/cli dev
npx @srijika/cli dev --runtime bun

# Attach Srijika safely to a populated Next.js App Router project:
npx @srijika/cli adopt . --framework next --dry-run --json
npx @srijika/cli adopt . --framework next --json

# Start or resume an immutable-source React migration:
npx @srijika/cli migrate react --source /old/react-app --target /new/srijika-app
# Or select the framework-aware Next.js App Router adapter:
npx @srijika/cli migrate next --source /old/next-app --target /new/srijika-next-app
npx @srijika/cli migrate status --target /new/srijika-app
npx @srijika/cli migrate verify --target /new/srijika-app
```

`npm create srijika@latest` resolves the public `create-srijika` launcher, which
delegates to the exact published `@srijika/cli` version.

`create` is the complete CLI-first onboarding path. It scaffolds the pinned app,
installs dependencies, validates the architecture, installs/recommends Srijika
Language Support when VS Code is available, and opens the exact project folder.
Srijika Studio is detected independently: an installed copy receives the same
project, while a missing copy is silently skipped. Use `--no-install`,
`--no-vscode`, `--no-extension`, `--no-studio`, or `--no-open` for automation.

Every generated project includes portable validation plus VS Code Run App, Check
Architecture, and Build App tasks, so Studio is never required.

`adopt --framework next` is the brownfield path for an existing populated App
Router application. Dry-run inventories the authoritative package manager,
lockfile, routes, aliases, Next TypeScript plugin, explicit `.ui.tsx` sources,
and server-only surfaces without writing. Apply runs the existing typecheck and
production build first, rechecks the source baseline, creates only missing
Srijika/editor/MCP/owner-test files, and emits exact merge instructions for every
existing file. It never rewrites `package.json`, application source, Next
configuration, scripts, versions, or the lockfile.

`migrate react` supports React Vite/CRA JavaScript and TypeScript projects.
`migrate next` adds a framework-aware App Router inventory for route groups,
dynamic segments, layouts, loading/error/not-found boundaries, route handlers,
metadata, server actions, middleware, public assets, environment usage, and
Next configuration. Both commands use the same session implementation and
never write to the source: they capture a bounded hash inventory,
create or resume a distinct target, and persist the reviewed slice plan and
source-to-target mappings under `.srijika/migrations/react/`. Use the [migration handoff](https://srijika.com/docs/studio-bridge/#resume-a-migration)
to review and apply one slice at a time through an MCP client. Every slice requires zero Srijika diagnostics,
architecture pass, TypeScript pass, and production build pass before the next
slice. Then use `migrate verify`; completion requires an unchanged source, full
mapped-or-ignored traceability, verified slices, and typecheck/build/test evidence.
The Next adapter additionally requires a Next production build and engine-owned
App Router parity. Remix, React Native, and Expo remain unsupported and fail closed.

`behavior-hook` and `store-slice` accept only a PascalCase suffix. The shared
writer derives the owner-prefixed filename, moves a flat gateway into its
canonical one-level folder, rewires imports, and removes the root copy in one
transaction.

Shared creation is also strict. `shared-ui` creates only pure UI plus optional
Types; `shared-widget` creates required UI + Connector with the same optional
Hook → Store → Logic → API chain as a Feature; `shared-capability` is headless
and requires at least one runtime flag (`--hook`, `--store`, `--logic`, or
`--api`). All three are created under the resolved `sharedRoot`
(`src/shared` by default) automatically.

Every command resolves `sourceOfTruth`, the configured entry, all twelve
architecture root/directory/suffix overrides, and exact profile
`feature-slot-part-v1` from `srijika.config.json`. Explicit invalid config,
case-insensitive name/suffix collisions, suffix overlap, traversal, and symlink
escapes fail closed. Root JSONC `tsconfig.json` is the alias authority:
`extends` and nonempty `references` are rejected, empty references are allowed,
`compilerOptions.baseUrl` may be a bounded project-relative path, and only exact
or slash-delimited terminal `/*` paths are accepted. The authoritative entry is validated and
counted even outside ownership roots.

## Check a third-party React component

From the app directory, run `srijika check --all` for ownership and preview
compatibility, then `srijika library types` for the installed TypeScript contracts.
For an upgrade, run `srijika library impact --package lucide-react --json`.
Use `srijika library graph` for the full graph or
`srijika library context --package lucide-react --tokens 500 --json`
for a bounded report. See the [React library guide](https://srijika.com/docs/react-libraries/).

## Choose a project check

Run these commands from a React project with a CLI that lists the mode flags in `srijika help`.
Version 0.9.1 runs the combined check only.

| Command                                  | What determines success                                      |
| ---------------------------------------- | ------------------------------------------------------------ |
| `srijika check --code`                   | Architecture and ownership rules, including blocked adoption |
| `srijika check --visual`                 | Compatibility with the TSX v1 visual compiler                |
| `srijika check` or `srijika check --all` | Both checks, as in previous versions                         |

Choose one mode per invocation. Run your application's TypeScript check separately.
For example, a native `<select>` in a React UI can pass ownership checks and still
produce a visual diagnostic. Importing business logic directly into that UI
fails ownership validation. Move the import to its connector.

```sh
srijika check --code ./apps/admin --json
srijika check ./apps/admin --visual --watch
```

For a bounded failure report, run `srijika check --code --report`. Add
`--edited src/features/home/Home.ui.tsx:12` to prioritize a known edit.
See [check reports](../../docs/CHECK-REPORTS.md) for comparison history,
backend checks and optional test investigation.

A one-time check exits with status 1 when a selected check fails. In the usual JSON output,
`architecture` or `ui` is `null` when skipped. The default keeps both objects.
With `--watch --json`, each scan writes one JSON object per line and sends
watch notices to standard error. The process keeps watching after diagnostics.
These flags apply to the project check command. Workspace checks and editor
validation retain their existing behavior.

`check --watch` uses one filtered recursive project-root watcher so config,
root `tsconfig.json`, the entry, resolved Feature/Shared roots, and future-root
ancestors can change without restart. It filters vendor/generated directories,
reloads config before a debounced check, stays alive after temporarily invalid
configuration, and returns to resolved filtering after recovery.

Existing React/Next repositories may declare the versioned
`adoption.ownership` contract documented in
[`docs/BROWNFIELD_ADOPTION.md`](../../docs/BROWNFIELD_ADOPTION.md). Run
`srijika adoption plan [project] --json` for governed/pending/blocked/excluded
coverage plus deterministic no-overwrite moves and exact rewires. `check`
strictly enforces adopted owners while reporting the rest as partial; partial
coverage is never printed as full-project success.

For Next.js projects, `check` also uses the versioned non-executing framework
adapter for exact `next/link`, `next/image`, and configured project presentation
components. App Router server/client violations and non-serializable boundary
props are reported as stable `SRIJIKA5001`–`SRIJIKA5005` diagnostics. The full
contract is in
[`docs/NEXT_FRAMEWORK_ADAPTER.md`](../../docs/NEXT_FRAMEWORK_ADAPTER.md).

React Query is not installed by default. Pass `--react-query` to `create` or
`init` when query caching, retries, invalidation, and server-state lifecycle are
part of the project.

Node compatibility mode is the default. Bun turbo mode is optional and is selected only for a detected Vite project. React continues to execute in the browser in either mode.

## Static browser projects

Use CLI 0.10.0 or later for these commands.
The vanilla template needs only a static HTTP server. Three.js and Phaser use
pinned local engine distributions. No template requires React or a bundler.

```sh
srijika create lights --template vanilla
srijika create orbit --template three
srijika create trail --template phaser
cd trail
npm install
npm run vendor
srijika add level twilight --dry-run --json
srijika add level twilight
srijika check .
python3 -m http.server 8080 --bind 127.0.0.1 --directory public
```

For Three.js, run the same install and vendor steps in `orbit`. Publish only
`public/`. Each project uses its own `srijika.browser.json`. Checks inspect
authored JavaScript files recursively, enforce 28 physical lines per script,
validate owner imports and report broken puzzle levels. The browser profile
has no TSX visual surface. See the [browser and game guide](https://github.com/bestmaa/srijika-studio/blob/main/apps/portal/src/content/docs/docs/browser-games.mdx).

The starter selects initial files. The checker accepts arbitrary declared
packages and subpaths, local modules, HTTPS modules and import maps.
A bundler or import map resolves package names in the browser. Add
`"levels": "grid-v1"` to enable grid checks independently of the renderer.

In React, keep the existing marker. Place plain JavaScript in an owner's
`js/` directory and call it from a connector or hook. Use `allowJs`,
`checkJs` and JSDoc with strict TypeScript. The CLI and portable checker
enforce the 28-line limit on these modules.

## Repeated project reads

Run `srijika live serve` in a marked project, then `srijika live read file:src/App.tsx` from a second terminal. Stop with `srijika live stop`. For an unknown selector try `srijika focus "order status" --tokens 900`. See the [live inspection guide](https://github.com/bestmaa/srijika-studio/blob/main/docs/LIVE-INSPECTION.md) and [focused search](https://github.com/bestmaa/srijika-studio/blob/main/docs/FOCUSED-SEARCH.md).

## Start with a reviewed product

Run `srijika create shop --blueprint restaurant --json` from the parent directory. Review the destination, module versions and verification steps. Repeat with `--apply <planId>` using the destination-specific approval. Preview does not create a directory. Creation checks the staged sources before making the project visible and refuses an existing destination. A changed manifest, directory or generator version needs another preview.

Choose `restaurant`, `commerce`, `crm`, `saas`, `game`, `custom` or a path to a version 1 JSON file. Start from the generated `srijika.blueprint.json` to plan a separate project. The lock records the initial selection and checks. Installation, external packages and migrations remain separate steps. For examples see [product blueprints](https://github.com/bestmaa/srijika-studio/blob/main/docs/PRODUCT-BLUEPRINTS.md).
