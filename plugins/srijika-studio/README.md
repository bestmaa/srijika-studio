# Srijika Studio plugin

This package connects an MCP client to Srijika projects with or without the desktop app. The bundled MCP server can inspect a code-first project, run the shared architecture validator, plan canonical Feature → Slot → Part files, and apply a reviewed one-time plan directly on disk. When Studio is running, the same server also reads and edits the canonical visual document through its authenticated loopback bridge.

For monorepos, one installed plugin serves any number of declared Srijika
applications without sharing their write boundary. `srijika workspace init`
generates a strict root manifest, VS Code multi-root file, and one explicit MCP
server per application. Aggregate CLI checks and Vite/Next owner-test evidence
remain project-ID-addressed; Desktop Studio still opens one application at a
time.

It can also coordinate a resumable migration from an existing React project to
a distinct new Srijika target. The source remains read-only. The engine captures
a source baseline, inventories every bounded source, builds a deterministic
import/ownership graph, persists reviewed payloads and source-to-target
traceability, applies them by bound review token, and fails
closed when behavior is unsupported or verification evidence is incomplete.
Review each slice with the client before applying it. The engine checks the resulting ownership graph and recorded evidence.
Compatibility and adapter findings are planning hints only and cannot be reviewed
or applied. Native completion also
rejects generic runtime ignores, bookkeeping-only mappings to starter files,
copied legacy trees, wrappers/re-exports, iframe/webview fallbacks, source-root
dependencies, open target graphs, and unowned target modules.

The plugin MCP entry point requires Node.js `>=22.13.0` and is a self-contained
bundle, including its TypeScript analysis runtime. It must start from an
isolated plugin copy without a repository-level `node_modules` and must not
contain a bare runtime import of `typescript`; package consumers of
`@srijika/mcp-server` continue to resolve declared package dependencies normally.

For code-first filesystem work, the plugin also publishes the strict Feature → Slot → Part → Shared creation contract. The client resolves an exact owner boundary before writing, creates only the required files for that owner kind, preflights every canonical path, and never invents alternate folders or overwrites existing files. The resolved Shared root (`src/shared` by default) is limited to pure UI Primitives, UI+Connector Widgets, and UI-less Headless Capabilities; shared code never imports Features and consumers use only public shared boundaries.

The bundled machine-readable contract also enforces behavior-free UI and
passive Types. Only a matching Connector renders an owner UI; the sole
cross-owner UI exception is pure composition of a canonical Shared UI
Primitive. UI cannot call Hooks (including `React.useState`), browser APIs, or
external runtime behavior; only type-only imports, styles/assets, safe React JSX
support, and JSX-only presentational bindings are allowed. Types use
`import type`/`export type`, contain no runtime values, and are not a runtime
chain step. Logic remains framework-free: React, query, router, and state
lifecycle concerns fail with `SRIJIKA4118`, while pure validation and transforms
remain valid. Custom roots/directories/suffixes stay project-bounded,
non-overlapping, case-insensitively distinct, suffix-non-overlapping,
traversal-free, and symlink-safe. Shared runtime
dependencies are acyclic, and PROMOTE/SPLIT recommendations are returned as
structured evidence.

Computed `import()`/`require()` targets under ownership roots fail as
`SRIJIKA4119` / `SRIJIKA-ARCH-UNPROVABLE-DYNAMIC-IMPORT`. Declared and reserved
project aliases must resolve to scanned governed source or fail as
`SRIJIKA4120` / `SRIJIKA-ARCH-UNRESOLVED-PROJECT-ALIAS`. TypeScript aliases come
from root JSONC `tsconfig.json`: `extends` and nonempty `references` are
rejected, empty references are allowed, `compilerOptions.baseUrl` must be
omitted, and only exact or slash-delimited terminal `/*` paths are accepted. A
Vite-only alias is unsupported until mirrored in `compilerOptions.paths`.
Relative and `src/...` source imports from governed
files must resolve inside the scanned configured ownership roots or fail as
`SRIJIKA4121` / `SRIJIKA-ARCH-UNRESOLVED-PROJECT-IMPORT`; CSS and static assets
remain exempt.

Architecture loading is fail-closed and live. No `architecture` block means
canonical defaults; an explicit block must declare exact profile
`feature-slot-part-v1`. Generated validation reloads current configuration.
CLI watch is a filtered project-root watcher that reloads config, observes
config/tsconfig/entry/resolved roots and future-root ancestors, and recovers
after temporarily invalid config. VS Code/Studio
exact-file and safe-move previews come from the canonical resolved planner.
The full project contract requires exact `sourceOfTruth: "tsx"`, a bounded
configured `entry` ending in the resolved UI suffix, and—when architecture is
present—the exact profile plus its twelve supported root/directory/suffix
overrides. The entry remains a strict, counted UI source outside the ownership
roots too. Studio live preview follows that entry, UI suffix, and matching
Connector suffix.

Reads and migrations are bounded and fail closed: 64 KiB project config, 1 MiB
TypeScript config, and at most 4,096 TS/JS sources, 32,768 entries, 4,096
directories, depth 32, 4 MiB per source, and 24 MiB total. Hook/Store
flat-to-folder expansion rewires the complete safe project source tree before
removing the flat gateway; it never commits a partial migration.

## Use

1. In a compatible host, add the repository directory as a local plugin marketplace. Select `srijika-studio@srijika-studio-local`.
2. Reload the plugin, then start a session with the Srijika Studio skill enabled. To use the standalone server, follow the [MCP setup guide](https://srijika.com/docs/studio-bridge/).
3. Open a generated Srijika folder. For code-first React checks, call `srijika_project_checks` with `{"profile":"code"}` before loading other groups. The combined `srijika_check_code_project` also checks TSX v1 visual compatibility. Use `srijika_get_code_project` for inventory and review the proposed plan before applying changes.
4. To convert an existing React app, create a migration from an
   absolute source path to a separate new target path. Review the scan and fixed
   ownership plan, read one byte-bounded immutable slice context, submit that
   native slice for review, apply its returned token,
   then let the engine execute verification before moving to the next slice.
   If semantic context disproves an inferred owner, use the bounded canonical
   ownership-review tool before the first slice review or apply.
   Do not submit command status claims, URLs, routes, viewports, screenshots, or
   artifact paths. For parity, call verify with `target` and optional
   `includeInstall`; the engine prepares isolated source/target runtimes, selects
   loopback ports, derives routes, and captures snapshot-bound DOM/PNG evidence.
5. Start Srijika Studio only for visual-document editing, hierarchy/layout inspection, or preview capture. Confirm the connection with a successful `srijika_get_capabilities` call.

The Windows launcher supports a native Windows Studio process and a Studio process started inside WSL. WSL defaults are distribution `Ubuntu` and the Windows username. Override unusual installations with `SRIJIKA_STUDIO_WSL_DISTRO`, `SRIJIKA_STUDIO_WSL_USER`, or `SRIJIKA_STUDIO_WSL_DATA_HOME`.

## Develop and verify

```bash
pnpm plugin:build
pnpm test:mcp
pnpm test:mcp:stdio
pnpm test:mcp:isolated
pnpm test:mcp:code
pnpm test:mcp:windows
pnpm test:mcp:tauri
```

Validate the plugin before installation. After updating a cached copy, reinstall it through the host and reload the session.

Browser parity additionally needs a Playwright runtime and Chromium on the
plugin host. If either is unavailable the capture and finalization remain
blocked; caller-provided screenshots are never accepted as verification.

## Security

Studio listens only on an ephemeral loopback port and creates a fresh bearer token for each process. The token stays in the user-private bridge descriptor and is never returned by MCP tools, health responses, logs, or UI status.

The canonical protocol, tools, recovery rules, and migration policy are documented under `skills/srijika-studio/references`.
