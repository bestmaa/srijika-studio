<img src="apps/studio/src-tauri/icons/128x128.png" width="64" height="64" alt="Srijika Studio" />

# Srijika Studio

[![Continuous integration](https://github.com/bestmaa/srijika-studio/actions/workflows/ci.yml/badge.svg)](https://github.com/bestmaa/srijika-studio/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)

Srijika Studio is a code-first toolkit for frontend and backend applications. Its React studio derives the hierarchy, contract inspector, diagnostics and live preview from typed UI source files (`.ui.tsx` by default). Studio saves the developer-owned TSX and uses `UiDocument` as the validated renderer model.

[Code-first guide](https://srijika.com/docs/code-first-plan/) · [Database setup](https://srijika.com/docs/backend-setup/) · [Typed clients](https://srijika.com/docs/typed-consumers/) · [Modules](https://srijika.com/docs/modules/) · [Change context](https://srijika.com/docs/context/) · [Browser projects](https://srijika.com/docs/browser-games/) · [Logo and installer assets](docs/BRANDING.md)

[Use React libraries](docs/REACT_LIBRARIES.md) with typed props and a safe preview.
[Trace an SDK upgrade](docs/LIBRARY_GRAPH.md) to its consumers and related tests.

[Measure a slow request](docs/PERFORMANCE.md) with local traces, query evidence and optional regression budgets.

[Plan a change](docs/TASKS.md) with `srijika task orders/field/note`. [Find an application](docs/WORKSPACE-DISCOVERY.md) in an existing repository, [inspect matching lines](docs/CONTEXT.md) or [preview a feature recipe](docs/FEATURE-RECIPES.md). [Trace a field to its callers and tests](docs/WORKSPACE-VIEW.md) using `srijika workspace view .` and check [local task activity](docs/TASK_DASHBOARD_DATA.md). See the [workspace and SDK roadmap](https://github.com/bestmaa/srijika-studio/issues/423).

Use matching 0.32.0 builds of the CLI, VS Code extension and MCP server for all four backends. If you have a 0.11.0 or 0.12.0 TypeScript project, [test the upgrade on a copy](docs/BACKEND_UPGRADE.md) first.

## Verify a change with Guard

The [0.32.0 Guard guide](docs/GUARD.md) covers live edit checks, verified module requirements and a build that waits for current test evidence. Run `npx @srijika/cli@0.32.0 guard policy --json` to inspect the current mode. Guard is off until you configure it or request a strict check.

## Build an application or game

Start locally with a [product blueprint](docs/PRODUCT-BLUEPRINTS.md). Pick `restaurant`, `commerce`, `crm`, `saas`, `game` or `custom`. Preview the destination and modules before passing its plan ID to the same command.

```sh
srijika create harbor --blueprint game --json
srijika create harbor --blueprint game --apply "$PLAN_ID"
srijika game check --project harbor --json
```

- [Inspect a project once](docs/LIVE-INSPECTION.md) and [find the files for a task](docs/FOCUSED-SEARCH.md) under a token budget.
- [Set project rules](docs/PRODUCT-PROFILES.md), [generate and verify levels](docs/LEVEL-WORKFLOW.md) or [add an editable service](docs/APPLICATION-GAME-SERVICES.md).
- [Review a pack upgrade](docs/PACK-LIFECYCLE.md) or [run a structured goal](docs/WORK-RUNNER.md) with approvals and a resumable checkpoint.
- Follow the [two complete examples](docs/PRODUCT-REHEARSAL.md) or [review the combined roadmap](docs/ROADMAP.md).

## React libraries

Use imported components directly in a UI and keep SDK methods in the owning hook.
Run `srijika check --all` and `srijika library types` to check structure, preview
support and installed contracts. Try the [venue example](examples/react-libraries).

## Measure a slow page

[Capture a local baseline](https://srijika.com/docs/performance/) before changing a service. Run `srijika performance inspect` on a saved trace and `srijika performance check --strict` against your project budget. [Open a finding in VS Code](docs/VSCODE_PERFORMANCE.md) to see the source location when available.

[Reuse authorized reads](docs/BACKEND_DATA_ACCESS.md) in a Node service or [load admin panels on demand](docs/ADMIN_NAVIGATION.md). Deploy the complete six-file admin together. For older hosts, build with `--bundle`. See [what changed](docs/ROADMAP.md#what-changed-in-0240).

## Review and reuse a module

To [inspect a module](docs/ROADMAP.md#what-changed-in-0230), run `srijika module status --project shop --json` on a standalone API or open **Modules** in VS Code. [Try the SQLite example](docs/MODULE-COMMANDS.md) to preview a change, review affected files and take ownership of a module. Approve database changes separately.

[Extract a feature](docs/FEATURE-EXPORT.md) and [install a local archive](docs/LOCAL-MODULE-ARCHIVES.md) in a second project without signing in. For a connected checkout, [review the requested action](docs/MODULE-INTENTS.md) against the current local revision.

## Inspect a change with fewer reads

Start with [a Compact V2 page](docs/CONTEXT.md#inspect-one-layer-at-a-time). Use `srijika expand` to open just one path, verified source location or group of callers. Preview the cost with `--estimate` before requesting details. For a broad review, a single detailed query can cost less than opening every layer.

Use [change-context](docs/WORKSPACE-COMPARE.md) on a commit or working tree, [trace a request to storage](docs/WORKSPACE-SERVICES.md#trace-a-request-to-storage) and [plan the checks](docs/AFFECTED-TESTS.md). [Disk reuse](docs/GRAPH-REUSE.md) and [local usage history](docs/USAGE.md#enable-recording-for-one-checkout) are independent opt-ins.

## Upgrade an existing project

Follow the [workspace upgrade guide](https://srijika.com/docs/workspace-upgrade/) to keep independent applications in place. Start with `srijika workspace discover . --json`. Preview a [version 3 registry](docs/WORKSPACE-SYNC.md) at an unmarked parent. Existing version 1 and 2 projects can keep their manifests. Review [build selection](docs/WORKSPACE-BUILD.md) and [storage](docs/ARTIFACTS.md) before approving changes.

For a [Rust API and a React site](docs/MIXED_WORKSPACES.md#inspect-and-check-the-registry) registered in `apps/srijika.workspace.json`, run from the parent directory.

```sh
srijika workspace inspect apps --json
srijika workspace check apps --json
```

Read each app's diagnostics first. In a trusted checkout, run [strict checks](docs/STRICT-WORKSPACES.md#check-a-mixed-registry-in-one-command) to verify compiler coverage. [Preview local servers](docs/WORKSPACE-DEV.md) before starting them. For a shared public API, [check its consumers](docs/WORKSPACE-SERVICES.md) and [generate Go, Rust or Python clients](docs/BACKEND_SDK.md). [Workspace usage reports](docs/USAGE.md#report-a-mixed-workspace) separate estimates from provider measurements.

## Try the faster development workflow

Install `@srijika/cli@0.32.0` to use the new commands. Start with the
[measured walkthrough](docs/INSPECTION.md) and
[strict workspace examples](docs/STRICT-VERIFICATION.md). Review
[feature selections](docs/FEATURE-SETS.md) and generate a
[client, contract tests and optional form](docs/RESOURCE-WORKFLOW.md)
before changing a database.

## Choose a backend

TypeScript and Hono remain the default. The [0.32.0 walkthrough](docs/BACKEND_PATHS.md) covers Go and Rust starters, custom hosts and a static admin. For Python 3.11+, [check an existing package, run a worker or switch HTTP hosts](docs/BACKEND_PYTHON_PATHS.md). FastAPI is optional.

[Install the CLI](docs/BACKEND_PATHS.md#install-from-npm) or try `npx --yes @srijika/cli@0.32.0 backend workspace options`. Node.js runs the CLI and the TypeScript server. Compiled Go and Rust servers can serve the static admin without Node.js.

| Target     | Starter           | Other host options                            | Managed storage            |
| ---------- | ----------------- | --------------------------------------------- | -------------------------- |
| TypeScript | Hono              | Node HTTP, custom adapter or direct calls     | PostgreSQL, PGlite, SQLite |
| Rust       | Axum with Tokio   | Custom router function or direct calls        | PostgreSQL, SQLite         |
| Go         | `net/http`        | Editable route registration or direct calls   | PostgreSQL, SQLite         |
| Python     | ASGI with Uvicorn | WSGI, FastAPI, custom adapter or direct calls | PostgreSQL, SQLite         |

- [Python](https://srijika.com/docs/python/) supports static checks with any library. Managed validation and permissions require a compatible [service and adapter](docs/BACKEND_PYTHON_ADAPTERS.md). Use `srijika backend check ./service --target python --architecture-only` to begin without installing a server.
- [Architecture-only](docs/BACKEND_PATHS.md#architecture-only-quickstart) checks ownership and the [backend line limit](docs/BACKEND_ARCHITECTURE_ONLY.md#adjust-the-backend-line-limit), which defaults to 28 meaningful lines.
- [Recheck changed Go packages and their importers](docs/BACKEND_GO_ARCHITECTURE.md#recheck-changed-go-packages) with `srijika backend check . --architecture-only --target go --incremental`.
- [Check an existing Go service package by package](docs/BACKEND_GO_ARCHITECTURE.md#adopt-one-package-at-a-time), [preserve legacy URLs](docs/BACKEND_BINDINGS.md#preserve-a-trailing-slash) and [map PostgreSQL tables with composite keys](docs/BACKEND_DISCOVERY.md#include-a-composite-key).
- [Managed](docs/BACKEND_PATHS.md#managed-quickstart) generates operations, validates input and exports a typed client. Add a first-owner admin or run headless.
- [Hybrid](docs/BACKEND_PATHS.md#hybrid-quickstart) combines generated operations with an editable action. The [native guide](docs/BACKEND_NATIVE_QUICKSTART.md) shows how to port it.

Run `pnpm test:backend-guides` with the documented toolchains to check a clean installation and an [existing project upgrade](docs/BACKEND_UPGRADE.md). Compare [measured workloads](docs/BACKEND_BENCHMARKS.md) and [rehearse a runtime switch](docs/BACKEND_RESTAURANT.md) before a rollout.

## Build an API and optional dashboards

These TypeScript commands work with the 0.11.0 baseline and the 0.32.0 CLI. Use Node.js 22.23.4 or newer. For a new PostgreSQL project, provision a database and supply its connection URL. Review the SQL before applying it.

```sh
export DATABASE_URL='postgresql://shop_owner:PASSWORD@HOST:5432/shop'
unset MIGRATION_DATABASE_URL
npx @srijika/cli backend workspace create shop --database postgres --apps admin,seller
npx @srijika/cli backend migrate plan shop/apps/api
npx @srijika/cli backend migrate apply shop/apps/api
npx @srijika/cli backend migrate inspect shop/apps/api
```

With `--apps admin`, [create the first owner](docs/BACKEND_ADMIN.md#create-the-first-owner) in the browser. Sign in and use **Team access** to grant staff access to selected HTTP methods and paths. To start with your own provider, use the editable token example with `--auth custom`. Upgrading the CLI leaves existing projects unchanged.

For local development, choose `--database pglite` or `--database sqlite` at workspace creation. For an existing local workspace, `backend promote` transfers rows and migration history to a clean PostgreSQL destination. Omit `--apps` for an API-only service. [PostgreSQL setup](docs/BACKEND_DATABASE_SETUP.md#start-directly-on-postgresql) · [SQLite setup](docs/BACKEND_DATABASE_SETUP.md#start-locally-with-sqlite) · [Local-to-server transfer](docs/BACKEND_DATABASE_SETUP.md#move-a-populated-sqlite-project-to-postgresql)

| What you want to build                                                      | Guide                                                                                                                    |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Declare a resource, select CRUD operations and write business logic         | [Compiler](docs/BACKEND_COMPILER.md) · [Operations](docs/BACKEND_OPERATIONS.md) · [Migrations](docs/BACKEND_POSTGRES.md) |
| Deploy an API for an external frontend or separate dashboard apps           | [Public schema and client](docs/BACKEND_PUBLIC_API.md) · [Workspace setup](docs/BACKEND_WORKSPACE.md)                    |
| Expose a role-aware admin on selected hosts                                 | [Admin setup and permissions](docs/BACKEND_ADMIN.md)                                                                     |
| Trace a change, review a diff and apply it from Studio, VS Code, CLI or MCP | [Impact graph](docs/BACKEND_IMPACT_GRAPH.md) · [Authoring tools](docs/BACKEND_AUTHORING.md)                              |
| Call a service or native program from a resource action                     | [Gateway protocol](docs/BACKEND_GATEWAYS.md)                                                                             |
| Run the complete Orders example and measurements                            | [PostgreSQL reference workflow](docs/BACKEND_ORDERS_REFERENCE.md)                                                        |

## Code-first milestone

The repository currently implements:

- a Tauri 2/Rust desktop boundary with React 19 and strict TypeScript 6;
- deterministic new-project scaffolding plus no-overwrite UI and architecture-aware
  Feature → Slot → Part creation with optional Connectors, Stores, and Hooks;
- a non-executing restricted-TSX compiler that emits source diagnostics, quick fixes, stable source ranges, and a derived `UiDocument`;
- a real Project Explorer, project-wide resolved-UI-suffix index, derived DOM preview, read-only source viewer, UI Nodes hierarchy, prop-contract Inspector, and Studio problems console;
- last-good preview behavior when the current source has errors;
- safe native resolved-UI-suffix reads, optimistic hash-checked atomic saves, and explicit non-overwriting project creation;
- direct project/file/node navigation into VS Code plus a managed frozen-lockfile install, run, open, stop, and build lifecycle;
- a polished interactive one-page Srijika starter that demonstrates pure UI, connector state, typed events, slots, responsive styling, and the pinned project toolchain;
- a Srijika VS Code extension for the same compiler diagnostics and fixes,
  including a bounded live App → Feature → Slot → Part / Shared import-export
  Structure Graph for individual projects and monorepo packages; and
- a shared Node-compatible CLI/developer engine for strict creation, incremental
  architecture checks, Vite HMR, toolchain doctoring, Desktop handoff, and optional
  explicit Bun turbo mode;
- first-class monorepo discovery with a validated workspace manifest, generated
  VS Code/MCP routing, and aggregate Vite/Next owner-test verification;
- fail-closed brownfield adoption for populated Next.js App Router applications,
  with a no-write plan, immutable source baseline, report-only diagnostics,
  create-only metadata, and engine-run typecheck/build gates; and
- the existing schema, component registry, renderer, semantic analyzer, and preview channel as reusable lower layers.

The old palette/drag/drop/Inspector mutation surfaces remain in the repository while migration tests are retained, but they are no longer active authoring entry points. A visual operation may return only when it can produce a bounded TSX source edit and pass through the normal compiler path. See [Code-first Srijika TSX](docs/CODE_FIRST_TSX.md).

## Quick start in WSL

Use Node.js 22.23.4 or newer for the full workspace and documentation portal. The published CLI supports Node.js 22.13.0 or newer. The workspace uses pnpm 11.18.0, TypeScript 6.0.3, and Rust 1.97.1.

```bash
cd /path/to/srijika-studio
pnpm install --frozen-lockfile
pnpm dev
```

Open the editor at `http://localhost:5173/` and the standalone live preview at `http://localhost:5173/preview`. Port 5173 is strict: startup fails instead of silently selecting another port.

Browser mode provides an in-memory project and does not receive filesystem, VS Code,
or process-launch authority. For the real independent-project workflow, start the
desktop shell:

```bash
pnpm tauri dev
```

The packaged developer workflow is also available without opening Desktop:

```bash
pnpm cli:build
pnpm srijika doctor /path/to/project
pnpm srijika check /path/to/project
pnpm srijika dev /path/to/project
pnpm srijika dev /path/to/project --runtime bun
```

For a monorepo containing multiple Srijika applications:

```bash
pnpm srijika workspace init /path/to/monorepo --dry-run
pnpm srijika workspace init /path/to/monorepo
pnpm srijika workspace check /path/to/monorepo
pnpm srijika workspace tests sync /path/to/monorepo
```

See [Srijika in a monorepo](docs/MONOREPO.md) for the manifest, Vite/Next,
Playwright, VS Code, MCP, Studio, CI, and shared-package contracts.

For an existing populated Next.js App Router application:

```bash
npx @srijika/cli adopt . --framework next --dry-run --json
npx @srijika/cli adopt . --framework next --json
```

See [Adopt an existing Next.js App Router project](docs/NEXT_ADOPTION.md) for
the no-overwrite transaction, server/framework classifications, merge
instructions, and verification gates.

For Payload CMS 3 projects, see the
[Payload CMS + Next.js integration profile](docs/PAYLOAD_NEXT_INTEGRATION.md).

Node remains the compatibility default. Bun is an optional explicit Vite runtime;
dependency installation always follows the project's declared package manager and
lockfile.

`New project` creates a complete folder containing `package.json`, `pnpm-lock.yaml`,
`srijika.config.json`, `srijika.toolchain.json`, source, assets, editor recommendations,
and a build-time architecture validator. The canonical starter lives at
`src/features/home`: its pure `Home.ui.tsx` is composed by an optional Connector,
feature Store, and a private `slots/navigation` subtree. Select a canonical feature,
slot, or part folder in Project Explorer to add only the capabilities that owner may
contain. The new source opens immediately across Source, UI Nodes, Preview, and
Inspector. Use the compact UI Sources list or click any file ending in the resolved
UI suffix in Project Explorer to switch views; double-click opens the exact location
in VS Code. Routes, services,
and intentionally cross-feature code remain normal VS Code work under the appropriate
owner or `src/shared`.
For an attached desktop project, the center preview, `Browser preview`, and `Open App`
all use one managed Vite application. `Run App` and `Build App` re-check the lockfile
and automatically synchronize exact dependencies when required. Once the managed
loopback server is ready, Studio embeds that exact app in the center panel; Browser
Preview opens it in Srijika's separate window and Open App uses the system browser.
Project CSS, assets, dependencies, Connector behavior, routes, and HMR therefore stay
identical in all three views. The dependency-free derived preview remains available
for browser demos and detached standalone UI files. In development, the scaffold's
Vite bridge adds source-location metadata to resolved-UI-suffix elements: clicking the embedded
live app selects the matching stable UI node, source range, and Inspector entry, while
selecting a Studio node outlines that live element. `Stop` terminates the tracked
process tree.

The Linux Tauri shell requires WebKitGTK and other native packages. Install the exact WSL prerequisites from [Development setup](docs/DEVELOPMENT.md) before running `pnpm tauri dev`.

## Quality gates

React Native + Expo tooling is available separately in
[`@srijika/native`](packages/native/README.md). Run `pnpm native:build`, then
`pnpm srijika-native create /absolute/path/my-mobile`. The generated mobile app
has its own dependencies, Native compiler/checks and Expo Go phone preview;
the existing React/Vite and Next.js workflows continue independently.

```bash
pnpm verify
pnpm test:e2e:web
cargo fmt --all -- --check
cargo clippy --locked -p project-store -p studio-core -- -D warnings
cargo test --locked -p project-store -p studio-core
```

Full-workspace Rust checks include the Tauri shell and therefore require the native packages documented above.

## Documentation

- [Backend feature and workspace structure](docs/BACKEND_ARCHITECTURE.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Generated admin and dashboard design](docs/GENERATED_ADMIN_DESIGN.md)
- [CLI and fast runtime](docs/CLI_AND_FAST_RUNTIME.md)
- [Monorepo setup and aggregate testing](docs/MONOREPO.md)
- [Existing Next.js App Router adoption](docs/NEXT_ADOPTION.md)
- [Payload CMS + Next.js integration](docs/PAYLOAD_NEXT_INTEGRATION.md)
- [Feature → Slot → Part ownership and structure rules](docs/FEATURE_SLOT_PART_ARCHITECTURE.md)
- [Code-first Srijika TSX rules and project flow](docs/CODE_FIRST_TSX.md)
- [UI document format](docs/UI_DOCUMENT_FORMAT.md)
- [Command and history system](docs/COMMAND_SYSTEM.md)
- [Component authoring](docs/COMPONENT_AUTHORING.md)
- [Development setup](docs/DEVELOPMENT.md)
- [Testing strategy](docs/TESTING.md)
- [MVP acceptance checklist](docs/MVP_ACCEPTANCE.md)
- [Roadmap and deliberate limits](docs/ROADMAP.md)

## Contributing

Srijika Studio welcomes bug fixes, focused features, tests, documentation, and
design discussions. Start with [CONTRIBUTING.md](CONTRIBUTING.md), use a descriptive
branch such as `fix/graph-zoom` or `feat/focused-subgraphs`, and open a pull request
with the checks you actually ran. General help belongs in GitHub Discussions;
security vulnerabilities must follow [SECURITY.md](SECURITY.md).

Community participation is governed by [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md),
and support guidance is available in [SUPPORT.md](SUPPORT.md).
