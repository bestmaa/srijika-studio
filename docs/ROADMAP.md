# Roadmap and deliberate limits

## 0.32.0 · Srijika Guard

The [milestone](https://github.com/bestmaa/srijika-studio/milestone/17) covers an opt-in local workflow. All seven steps include tests and documentation. See the [Guard guide](GUARD.md) for installation, verification and rollback.

1. [Policy and pack trust](https://github.com/bestmaa/srijika-studio/issues/560) — accept only declarative requirements, approved digests and exact installed pins.
2. [Project memory](https://github.com/bestmaa/srijika-studio/issues/561) — isolate local decisions and invalidate evidence on relevant changes.
3. [Edit feedback](https://github.com/bestmaa/srijika-studio/issues/562) — share bounded diagnostics and honor existing edit claims.
4. [Reviewed tests](https://github.com/bestmaa/srijika-studio/issues/563) — select affected tests and separate planning from execution.
5. [Completion](https://github.com/bestmaa/srijika-studio/issues/564) — evaluate the current revision against full required evidence.
6. [Build integration](https://github.com/bestmaa/srijika-studio/issues/565) — preview a guarded package build and verify the proposed revision in CI.
7. [Integration rehearsal](https://github.com/bestmaa/srijika-studio/issues/566) — exercise a generated product and the portable policy exchange. See [Guard](GUARD.md).

## What changed in 0.31.0

The [combined roadmap](https://github.com/bestmaa/srijika-studio/issues/553) grouped the work into six milestones. The first five mark development phases. Install 0.32.0 to use them together.

| Milestone | What to try                                                                                                                                                   |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0.26      | [Reuse inspection results](LIVE-INSPECTION.md), [rank task files](FOCUSED-SEARCH.md) and [measure repeated reads](LIVE-BENCHMARK.md)                          |
| 0.27      | Choose [project rules](PRODUCT-PROFILES.md) and [check saved code](PRODUCT-POLICY-CHECKS.md)                                                                  |
| 0.28      | Review an editable [service](BLUEPRINT-BUSINESS.md) or [browser product](BLUEPRINT-BROWSER.md)                                                                |
| 0.29      | Configure [game rules](GAME-RULES.md), [generate levels](GAME-GENERATION.md), [verify routes](GAME-SOLUTIONS.md) and [replace the renderer](GAME-ADAPTERS.md) |
| 0.30      | [Review a pack](PRODUCT-PACKS.md), [upgrade or restore it](PACK-LIFECYCLE.md) and [try six additional services](APPLICATION-GAME-SERVICES.md)                 |
| 0.31      | [Describe a goal](PRODUCT-WORK.md), [review work budgets](WORK-POLICY.md), [run it](WORK-RUNNER.md) and [verify a repair](WORK-VERIFY.md)                     |

See the [restaurant and game rehearsal](PRODUCT-REHEARSAL.md) for measured examples, failures and recovery. Existing projects keep their current behavior until they opt into the new workflows. Keep the CLI, launcher, MCP server, Native starter and editor on matching versions.

## What changed in 0.25.0

The [React library roadmap](https://github.com/bestmaa/srijika-studio/issues/519) connects the compiler, editor and CLI.

1. [Use external components](REACT_LIBRARIES.md) in a typed UI and keep SDK methods and cleanup in the owning hook.
2. Preview a package as a read-only label. Require exact registrations or restrict external JSX imports when needed.
3. [Inspect dependency impact](LIBRARY_GRAPH.md), check installed types and request compact context for one package.

## What changed in 0.24.0

The [performance roadmap](https://github.com/bestmaa/srijika-studio/issues/493) follows a slow request from measurement to a repeatable check.

- [Capture and compare traces](PERFORMANCE.md) from TypeScript, Go, Rust or Python. Separate cold and warm samples, check query evidence and set project budgets. Use `performance fix --preview` to review suggestions without changing code.
- [Inspect a trace in VS Code](VSCODE_PERFORMANCE.md). Choose a trusted local executable and follow findings to their source.
- [Share scoped reads](BACKEND_DATA_ACCESS.md) in Node, return changed records, bound worker concurrency and check PostgreSQL wait times.
- [Serve the optional admin panels](ADMIN_NAVIGATION.md) with the main script. Existing four-file hosts can continue with `--bundle`.

## What changed in 0.23.0

The [portable modules roadmap](https://github.com/bestmaa/srijika-studio/issues/467) starts with a local workflow that works without an account.

- [Try a bundled module on SQLite](MODULE-COMMANDS.md). Inspect local edits, pause managed TypeScript routes and review removal or a transfer of ownership. Check [Go, Rust and Python support](MODULE-NATIVE-LIFECYCLE.md) before changing host registration.
- [Review a feature](FEATURE-EXPORT.md), [install it from a local archive](LOCAL-MODULE-ARCHIVES.md) and [recover source after an upgrade](MODULE-COMMANDS.md#recover-a-completed-or-interrupted-upgrade). Database changes require separate review.
- Inspect installed modules in VS Code or through [read-only queries](PROJECT-QUERIES.md#inspect-local-modules). For optional connected workflows, [verify registry packages](MODULE-REGISTRY.md), [pair a checkout](MODULE-CONNECTIONS.md) and [approve an exact request](MODULE-INTENTS.md).

## What changed in 0.22.0

The [release checklist](https://github.com/bestmaa/srijika-studio/issues/445) covers two groups of changes. Existing workspaces can keep their manifests, database and Compact V2 readers.

- **#430–431, #436 and #439–443** · [Open one result at a time](CONTEXT.md#inspect-one-layer-at-a-time). Request a path and owner, verified source evidence or a bounded neighborhood. Preview cost, check coverage and choose a new budget when the next complete row will not fit.
- **#432, #434 and #435** · [Review a commit or working tree](WORKSPACE-COMPARE.md#review-git-changes-in-one-checkout). [Trace a request to storage](WORKSPACE-SERVICES.md#trace-a-request-to-storage), then [select checks](AFFECTED-TESTS.md) and review reasons to run the full suite.
- **#433 and #437** · [Reuse graph summaries](GRAPH-REUSE.md#concurrent-local-readers) across local processes. [Enable usage recording](USAGE.md#enable-recording-for-one-checkout) separately for one checkout. Estimates and provider counters stay separate.

## What changed in 0.21.0

The [release tracker](https://github.com/bestmaa/srijika-studio/issues/423) groups 24 issues. Choose a starting point for your project.

- **#399–401** · [Inspect and check a version 3 registry](MIXED_WORKSPACES.md#inspect-and-check-the-registry), then run strict checks across independent roots. Keep existing version 1 and 2 manifests.
- **#402–405** · [Set client URL prefixes](BACKEND_PUBLIC_API.md) and refresh mounted queries when switching accounts or services. Generate only the React helpers used by the selected operations. Check [gateway response validation](BACKEND_GATEWAYS.md) across runtimes.
- **#406–409** · Read [architecture coverage and strict diagnostics](STRICT-WORKSPACES.md#read-architecture-coverage) before relying on a compiler result. Choose a UI line budget when needed.
- **#410–413** · [Declare service owners and dependencies](WORKSPACE-SERVICES.md), trace mounted consumers and review [affected builds](WORKSPACE-BUILD.md).
- **#414–417** · Generate [Go](BACKEND_SDK_GO.md), [Rust](BACKEND_SDK_RUST.md) or [Python](BACKEND_SDK.md) clients from a public contract. Check compatibility against an approved snapshot.
- **#418–420** · [Record provider counters](USAGE.md#record-usage-from-a-provider-response) and compare usage across registered roots. Keep response estimates separate.
- **#421–422** · [Preview local development commands](WORKSPACE-DEV.md) and [trace one field](https://srijika.com/docs/context/#trace-a-field-across-apps) within an estimated token budget.

## Earlier milestones

The [0.20.0 roadmap](https://github.com/bestmaa/srijika-studio/issues/386) delivered 49 changes in one coordinated release. Start with the [upgrade guide](https://srijika.com/docs/workspace-upgrade/). Explore [mixed workspaces](MIXED_WORKSPACES.md), [dependency paths](WORKSPACE-VIEW.md), [verified progress](TASK_DASHBOARD_DATA.md), [Rust browser bindings](WEB-BINDINGS.md) and [extension contracts](EXTENSION-SDK.md). The intermediate milestones organized development. They were not separate package releases.

The [0.16.0 roadmap](https://github.com/bestmaa/srijika-studio/issues/334) covers [project discovery](WORKSPACE-DISCOVERY.md), [field evidence and receipts](CONTEXT.md), [task briefs and local decisions](TASKS.md), [feature recipes](FEATURE-RECIPES.md) and [incremental strict checks](STRICT-WORKSPACES.md).

Follow the [code-first tracker](https://github.com/bestmaa/srijika-studio/issues/77) for the original CLI work and the [backend roadmap](https://github.com/bestmaa/srijika-studio/issues/122) for native servers and adapters.

[Code-first guide](https://srijika.com/docs/code-first-plan/) · [Database setup](https://srijika.com/docs/backend-setup/) · [Typed clients](https://srijika.com/docs/typed-consumers/) · [Modules](https://srijika.com/docs/modules/) · [Change context](https://srijika.com/docs/context/) · [Browser projects](https://srijika.com/docs/browser-games/)

The [0.32.0 release](https://srijika.com/reference/backend_paths/) keeps TypeScript and Hono as the default and supports Go, Rust and Python. For an existing 0.11.0 API, [rehearse the upgrade](https://srijika.com/reference/backend_upgrade/) on a copy first.

The [project creation and inspection roadmap](https://github.com/bestmaa/srijika-studio/issues/285) covers [strict setup and reviewed generation](INSPECTION.md), [project summaries](PROJECT-SUMMARY.md), [affected tests](AFFECTED-TESTS.md) and [local usage reports](USAGE.md).

## Current — code-first UI foundation

Implemented in the repository:

- restricted typed TSX as the single persisted UI source of truth;
- TSX compiler diagnostics, quick fixes, source maps, conditional expressions, nullish fallback, and connector slots;
- normalized typed `() => void` event props for safe button bindings;
- last-good derived `UiDocument` preview with explicit stale state on errors;
- full Project Explorer, project-wide UI-source indexing, read-only source navigation, UI Nodes, contract/diagnostics Inspector, and Studio problems console;
- exact file/node VS Code deep links validated at the native project boundary;
- deterministic React 19 project scaffolding with a polished interactive Home page, React Compiler, Connector + UI Slot structure, exact versions, and a portable frozen lockfile;
- safe project create/open plus bounded, hash-checked atomic `.ui.tsx` persistence;
- native managed dependency status/install, application start/stop, and production build commands; and
- VS Code diagnostics and Quick Fixes powered by the same compiler; and
- retained actual-DOM renderer, component registry, semantic analyzer, appearance, and preview surfaces.

The older palette/IR mutation UI and command engine remain as inactive migration/test infrastructure until an operation has a lossless TSX source writer. They are not active Studio authoring entry points.

The Linux Tauri shell check, build, full-workspace tests, and Clippy gates pass when its native libraries are available. An interactive run in a fresh WSL installation first requires the packages listed in [Development setup](https://srijika.com/reference/development/).

## Next — code-first platform hardening

These remain beyond the current milestone:

- rename/move filesystem transactions and event-driven native watching (the current index uses bounded hash refreshes);
- additional lossless Studio-to-TSX visual edits beyond literal text and compiler quick fixes;
- a reusable design-token, class, breakpoint, and component-variant registry;
- public custom-component package loading and registry-supplied TSX code-generation adapters;
- generics, multi-argument/result-bearing actions, and custom connector-reference implementations;
- explicit format and component migration runners when version 2 is introduced;
- signed embedded Node/pnpm sidecars and toolchain version switching (development builds currently resolve fixed host commands);
- signed Windows, macOS, and Linux release pipelines on native/compatible CI runners.

## Phase 2 — API and business logic

The CLI candidate can generate typed servers, clients and a static admin. The visual workbench has five planned improvements.

- Edit typed API contracts and connect actions.
- Connect state, resource and action symbols to the existing expression system.
- Add panels for endpoint composition, data binding, diagnostics and local execution.
- Give UI event bindings stable action IDs.
- Serve the Vite assets and Rust routes from one binary on one port.

Restricted UI TSX describes presentation and typed connections. Business logic belongs in the backend.

## Phase 3 — Plugins and collaboration

- schema- and compiler-aware natural-language project edits;
- reviewable source transactions using expected hashes, compiler diagnostics, and the semantic validator;
- safe custom hooks/code-reference packaging and capability permissions;
- desktop component extensions and a public marketplace for reusable components
- collaboration transport and eventual CRDT support.

Clients will propose typed TSX and Connector source edits. Derived JSON and the preview DOM stay read-only.
