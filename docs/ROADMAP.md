# Roadmap and deliberate limits

The [0.20.0 roadmap](https://github.com/bestmaa/srijika-studio/issues/386) delivered 49 changes in one coordinated release. Start with the [upgrade guide](https://srijika.com/docs/workspace-upgrade/). Explore [mixed workspaces](MIXED_WORKSPACES.md), [dependency paths](WORKSPACE-VIEW.md), [verified progress](TASK_DASHBOARD_DATA.md), [Rust browser bindings](WEB-BINDINGS.md) and [extension contracts](EXTENSION-SDK.md). The intermediate milestones organized development. They were not separate package releases.

The [0.16.0 roadmap](https://github.com/bestmaa/srijika-studio/issues/334) covers [project discovery](WORKSPACE-DISCOVERY.md), [field evidence and receipts](CONTEXT.md), [task briefs and local decisions](TASKS.md), [feature recipes](FEATURE-RECIPES.md) and [incremental strict checks](STRICT-WORKSPACES.md).

Follow the [code-first tracker](https://github.com/bestmaa/srijika-studio/issues/77) for the original CLI work and the [backend roadmap](https://github.com/bestmaa/srijika-studio/issues/122) for native servers and adapters.

[Code-first guide](https://srijika.com/docs/code-first-plan/) · [Database setup](https://srijika.com/docs/backend-setup/) · [Typed clients](https://srijika.com/docs/typed-consumers/) · [Modules](https://srijika.com/docs/modules/) · [Change context](https://srijika.com/docs/context/) · [Browser projects](https://srijika.com/docs/browser-games/)

The [0.20.0 release](https://srijika.com/reference/backend_paths/) keeps TypeScript and Hono as the default and supports Go, Rust and Python. For an existing 0.11.0 API, [rehearse the upgrade](https://srijika.com/reference/backend_upgrade/) on a copy first.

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
