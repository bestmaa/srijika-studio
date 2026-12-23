# Srijika Studio plugin architecture

## Purpose

The MCP server has two independent adapters. Project tools let an MCP client inspect,
validate, plan, and safely scaffold the canonical TSX project without Desktop
Studio. With an authenticated [Studio bridge](https://srijika.com/docs/studio-bridge/), a client can inspect the live document, hierarchy, layout and preview. The visual tools use the document operations supported by the current desktop build. Keep the TSX files as the source of truth for code-first projects.

```mermaid
flowchart LR
  C["MCP client"] --> M["Srijika MCP stdio server"]
  M --> P["CLI-first project adapter"]
  P --> E["Shared developer engine"]
  E --> T["TSX + Feature / Slot / Part files"]
  M -. "Studio available" .-> B["Authenticated bridge client"]
  B --> H["Tauri loopback HTTP relay"]
  H --> R["Frontend RPC dispatcher"]
  R --> A["Automation protocol"]
  A --> D["Document engine and history"]
  D --> V["Canvas, hierarchy, inspector, preview, TSX"]
```

Generated React projects include `.mcp.json`, `.vscode/mcp.json` and project instructions.
For a source checkout, [run the local MCP build](https://srijika.com/docs/studio-bridge/#update-a-project-connection).
Running `npx -y @srijika/mcp-server@0.14.0 --project .` bounds all code-project tools to
that project. The read tools publish metadata, canonical files, and diagnostics;
the plan/apply pair uses the same atomic no-overwrite scaffold service as CLI and
VS Code. A missing Studio descriptor affects only visual document/preview tools.

For read-only inspection, add `--profile context` to the command. A recognized
React or browser project offers context and checks. A backend also offers
offline preview. Without a project marker the server offers documentation
but no project tools. Omit the flag to keep the default full profile.

## Layers

| Layer               | Source                                 | Responsibility                                                                      |
| ------------------- | -------------------------------------- | ----------------------------------------------------------------------------------- |
| Plugin package      | `plugins/srijika-studio`               | Install metadata, skill, launcher, MCP bundle, protocol manifest                    |
| MCP server          | `packages/mcp-server`                  | Focused tools/resources, schemas, structured errors, bridge discovery               |
| Automation protocol | `packages/automation-protocol`         | Version constants, read models, high-level operations, atomic executor, adapters    |
| Tauri relay         | `crates/studio-bridge`                 | Per-process auth, bounded loopback HTTP, frontend event relay                       |
| Desktop integration | `apps/studio/src-tauri`                | Descriptor lifecycle and Tauri commands/events                                      |
| Frontend dispatcher | `apps/studio/src/lib/studio-bridge.ts` | Route RPC methods to the active Studio store and commit one validated history entry |

## Write transaction

1. The MCP client reads the current page revision.
2. The MCP server validates the tool payload.
3. The bridge authenticates the request and relays it to the editor.
4. `applyOperations` executes against a private working document.
5. Canonical schema, graph, registry, and semantic validation run.
6. On success, Studio commits the final document once and returns generated IDs plus the new revision.
7. On any failure, Studio keeps the original document unchanged.

This makes a batch one undoable history entry and prevents a stale request from overwriting newer work.

## Code-first architecture guidance

The MCP server exposes `srijika://docs/code-first-architecture` as a compact,
read-only JSON contract. It gives MCP clients the same Feature → Slot → Part rules as
Studio, VS Code, and generated-project validation:

```text
UI ← Connector → Hook → Store → Logic → API
```

UI and Connector are required for every Feature, Slot, Part, and Shared Widget.
The remaining capabilities are optional, but an existing intermediate
capability cannot be skipped for the same behavior. Shared UI and Shared
Headless Capability use their stricter exceptions below. The resource also
publishes the deterministic v1 recommendation IDs and thresholds, cache/state
ownership, child-Connector composition, and Part → Slot → Feature → resolved
`{sharedRoot}` (`src/shared` by default) promotion rules. This is a documentation resource only; it does
not change the bridge protocol or document format.

The resource defines the source boundaries below.

```text
SRIJIKA4101  SRIJIKA-ARCH-UI-RUNTIME-IMPORT
SRIJIKA4116  SRIJIKA-ARCH-DIRECT-CHILD-UI
SRIJIKA4117  SRIJIKA-ARCH-PASSIVE-TYPES
SRIJIKA4118  SRIJIKA-ARCH-LOGIC-RUNTIME-CONCERN
SRIJIKA4119  SRIJIKA-ARCH-UNPROVABLE-DYNAMIC-IMPORT
SRIJIKA4120  SRIJIKA-ARCH-UNRESOLVED-PROJECT-ALIAS
SRIJIKA4121  SRIJIKA-ARCH-UNRESOLVED-PROJECT-IMPORT
```

Only the matching Connector renders an owner UI. A parent or sibling composes
the child Connector; only a pure UI may directly compose a canonical Shared UI
Primitive. UI cannot call identifier/property Hooks (`useHome()`,
`React.useState()`), use browser/runtime APIs (`fetch`, `XMLHttpRequest`,
`WebSocket`, `localStorage`, `sessionStorage`), or import runtime layers. Types
files are passive interfaces/type aliases consumed through `import type` and
`export type`; they cannot declare, export, or reference runtime values.
Every UI also blocks external runtime behavior modules and callable utilities;
external imports are limited to types, styles/assets, safe React JSX support,
and presentational bindings used exclusively as JSX tags.

Logic remains framework-free and deterministic. Pure validation,
authorization, transforms, aggregation, and orchestration through the matching
API remain valid, while React/Hook, React Query/query-cache, router, and
client-state lifecycle concerns fail with `SRIJIKA4118`. The resource routes
those concerns to Hook, Connector, or Store and request transport to API.

Computed `import()` and `require()` targets inside governed ownership roots fail
with `SRIJIKA4119`; only static string or no-substitution template targets are
provable. A declared or reserved project alias that does not resolve to a
scanned governed source fails with `SRIJIKA4120`.
Any relative or `src/...` source import made by a governed file must resolve
inside the scanned configured Feature/Shared roots or fail with `SRIJIKA4121`.
CSS and static assets are exempt; external dependencies use bare npm specifiers.

The resolved `{sharedRoot}` (`src/shared` by default) is a strict ownership
root. Place reusable code in one of the three composite kinds below.

| Shared kind                | Required                  | Optional                       | Forbidden                        |
| -------------------------- | ------------------------- | ------------------------------ | -------------------------------- |
| Shared UI Primitive        | pure UI                   | Types                          | Connector and every runtime file |
| Shared Widget              | UI + Connector            | Hook, Store, Logic, API, Types | arbitrary folders/files          |
| Shared Headless Capability | one runtime layer minimum | Hook, Store, Logic, API, Types | UI and Connector                 |

MCP clients create them with the public structure kinds `shared-ui`,
`shared-widget`, and `shared-capability`. A primitive receives everything by
typed props/events. A widget is consumed through its Connector. A headless
capability is consumed through its highest available Hook, Store, Logic, or API
boundary. Shared code never imports a Feature, Feature consumers never reach a
private shared file, and no client may invent `utils`, `common`, barrels, or
deeper shared nesting. Owner folders use their exact derived kebab-case names,
and runtime dependencies between Shared owners must remain acyclic; type-only
edges do not form runtime cycles.

Hook and Store gateways start flat. The MCP plan/apply tools accept
`behavior-hook <Behavior>` and `store-slice <Concern>` structure requests. The
shared writer derives owner-prefixed names, atomically moves the gateway into
the resolved `{hooksDirectory}/` or `{storesDirectory}/` (`hooks/` and
`stores/` by default), rewires imports across the complete bounded project
source tree, and removes the root file. TS/JS family sources are considered;
declarations, vendor/build directories, and nested Srijika projects are not.
Unsafe entries, symlinks, incomplete scans, stale source, or byte-limit failures
abort before the first write. The MCP resource marks mixed layouts, alternate
names, `index.ts`, private imports, and deeper capability folders as errors.

The resource also publishes the validated `srijika.config.json` architecture
surface. Custom Feature/Shared roots are bounded project-relative and
non-overlapping; slot/part/hook/store directory names are distinct single
segments; canonical suffixes are case-insensitively distinct, non-overlapping
basename-only `.tsx`/`.ts` values.
Traversal, absolute paths, backslashes, overlapping roots, and filesystem
symlink escapes are rejected before an adapter discovers, reads, plans, or
writes project files.

The complete project contract requires `"sourceOfTruth": "tsx"` and a
normalized project-relative `entry` ending in the resolved `uiSuffix`. The
optional architecture block has exact profile `feature-slot-part-v1` plus all
twelve supported override fields: `featuresRoot`, `sharedRoot`,
`slotsDirectory`, `partsDirectory`, `hooksDirectory`, `storesDirectory`,
`uiSuffix`, `connectorSuffix`, `storeSuffix`, `logicSuffix`, `apiSuffix`, and
`typesSuffix`. Omitted override fields use canonical defaults.

An absent `architecture` block means canonical defaults. Once the block exists,
the exact `feature-slot-part-v1` profile is mandatory; missing or unsupported
profiles fail closed on generated validation, CLI, VS Code, Studio, and MCP.
The generated validator reloads current project configuration on every run.
`check --watch` uses a filtered project-root watcher for config, root
`tsconfig.json`, entry, resolved roots, and future-root ancestors and recovers
after temporarily invalid config. VS Code/Studio exact-file and safe-move
previews use the canonical planner instead of reconstructing hardcoded paths.

The root TypeScript configuration is parsed as JSONC. `extends` is rejected;
`references` may be absent or empty but cannot be nonempty; and
`compilerOptions.baseUrl` must be omitted. Srijika accepts only exact and
slash-delimited terminal `/*` `compilerOptions.paths` mappings, takes the first
target, and requires it to remain within the project.
Generated `@/`, `@features/`, and `@shared/` mappings are understood. Reserved
local-looking `~/`, `#...`, `@app`, and `@src` imports fail closed when they do
not resolve. Vite-only aliases are unsupported unless the same mapping is
declared in `tsconfig.json`; ordinary npm package specifiers remain external.

The configured UI `entry` is authoritative even outside the configured roots:
it is included in the complete source budget and receives the strict UI and
`SRIJIKA4119`–`SRIJIKA4121` checks. All project readers reject symlinked roots, metadata, sources, and path
ancestors. Config reads are capped at 64 KiB and `tsconfig.json` at 1 MiB. The
architecture and migration corpus is capped at 4,096 source files, 32,768
entries, 4,096 directories, depth 32, 4 MiB per source, and 24 MiB total; an
incomplete corpus fails rather than returning a partial validation or rewire.

Studio's managed Vite bridge reads the same config at runtime: it opens the
configured `entry`, discovers the configured `uiSuffix`, and imports the
matching configured `connectorSuffix`. Legacy generated bridges are upgraded
only when recognizable; application-owned custom bridges are preserved.

`SRIJIKA-ARCH-RECOMMEND-PROMOTE-OWNER` is emitted with
`owner-consumers=2` evidence on the blocking private-ownership diagnostic and
points at the nearest common Part → Slot → Feature → Shared owner.
`SRIJIKA-ARCH-RECOMMEND-SPLIT-OWNER` is emitted as non-blocking `SRIJIKA4202`
only above the exact 200/300/16 UI guardrails (201/301/17).

The companion `srijika://docs/cli-runtime` resource publishes the shared
developer-workflow contract. MCP clients should prefer `srijika create`, `init`, `add`, `check`,
`doctor`, `dev`, `build`, and `studio` instead of reconstructing package-manager
or runtime decisions. Node is the compatibility default; Bun is explicit,
Vite-only, and never changes dependency resolution.

The starter is minimal by default and does not install TanStack Query or emit a
Query Provider. `srijika create <directory> --react-query` is the explicit
opt-in when server cache, retry, invalidation, or mutation lifecycle is needed.
This is independent of Node versus Bun selection.

## Authentication and local security

MCP versions 0.12.0, 0.13.0 and 0.14.0 and their matching desktop source builds use
`studio-bridge-v1.json` in the user's local `studio.srijika.desktop` data
directory. An existing matched installation can retain its own default.
For a protocol 1.0 mixed installation, set `SRIJIKA_STUDIO_BRIDGE_DESCRIPTOR`
to the same private absolute file for the desktop and the MCP server. See
[Connect different versions](https://srijika.com/docs/studio-bridge/#connect-different-versions)
for the Windows, WSL, macOS and Linux steps. Restart both processes and call
`srijika_get_capabilities` to verify the authenticated connection.

- Studio binds only `127.0.0.1` on an OS-selected ephemeral port.
- Every Studio process creates a fresh 256-bit bearer token.
- The endpoint/token descriptor is atomically stored in the current user's application-data directory. Unix permissions are `0600`; Windows relies on the per-user LocalAppData ACL.
- Every HTTP route requires constant-time bearer verification, including health.
- The client rejects non-loopback descriptor endpoints and checks instance ID/PID health before RPC.
- Header, body, concurrency, and response time limits bound resource use.
- Health, status, diagnostics, and MCP results never include the token.

## Image-to-UI path

An MCP client that supports image inspection can use a screenshot to plan a layout.
Query the component catalog, then send versioned JSON operations through
`srijika_import_design_plan`. The image stays outside the Studio bridge.
Inspect the preview and use the capabilities reported by the running build
to check the result.

## Independent versions

| Version            | Initial value | Change when                                                   |
| ------------------ | ------------- | ------------------------------------------------------------- |
| Plugin             | `0.1.0`       | Packaging, skill, launcher, or bundled server release changes |
| Tool               | `0.1.0`       | MCP tool/resource implementation changes                      |
| Bridge protocol    | `1.0`         | Request/response semantics break                              |
| Document format    | `1`           | Persisted canonical AST shape breaks                          |
| Component manifest | Per component | A registered component port contract changes                  |

Compatible changes add optional response fields, new operation kinds, or capability flags. Breaking payload changes require a `ProtocolAdapterRegistry` adapter. Persisted AST changes require a document migration. Deprecated aliases remain visible in capabilities until a declared breaking release.

## Local build and validation

Use Node.js 22.23.4 or newer, pnpm 11.18.0 and the repository Rust toolchain.
From the repository root, build the MCP package and the bundled server together.

```bash
pnpm install --frozen-lockfile
pnpm --filter @srijika/mcp-server build
pnpm test:mcp
pnpm test:mcp:isolated
cargo test --locked -p studio-bridge -p srijika-studio
```

Validate the plugin manifest and its instructions using your client's
plugin validation tools. Keep the client's required filenames and metadata
keys. For clients that support the repository marketplace, install
`srijika-studio@srijika-studio-local` and reload the configured server.

The plugin's `.mcp.json` starts `node scripts/run-mcp.mjs`. On Windows,
the launcher uses the native server for a Windows desktop and starts the
bundled server inside WSL for a WSL desktop. This keeps both endpoints on
the same loopback interface. Set `SRIJIKA_STUDIO_WSL_DISTRO` or
`SRIJIKA_STUDIO_WSL_USER` if the defaults of `Ubuntu` and the Windows
username do not apply. Use `scripts/run-mcp.cmd` for an explicit Windows
launch or `scripts/run-mcp.sh` on Unix.

The installed plugin does not rely on repository workspaces or a neighboring
`node_modules`: its MCP entry point is one self-contained bundle, including the
TypeScript parser. The publishable `@srijika/mcp-server` package remains a
normal package and declares `typescript` as a runtime dependency; this is
intentionally separate from the isolated plugin artifact.

## Evolution checklist

When Studio architecture changes:

1. Change the canonical contracts/document engine first.
2. Add a migration or protocol adapter and contract tests.
3. Update frontend RPC routing and MCP input schemas.
4. Update `CAPABILITIES`, documentation resources, skill references, and `assets/protocol-manifest.json`.
5. Rebuild the bundled MCP file.
6. Run mixed-version rejection, atomic rollback, native bridge, plugin validation, and real MCP handshake tests.
7. Update the plugin cachebuster through the plugin-creator script; do not hand-edit release cache metadata.
